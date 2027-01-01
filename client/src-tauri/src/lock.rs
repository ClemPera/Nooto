use aes_gcm::{Aes256Gcm, Key};
use argon2::{
    Argon2, PasswordHasher, PasswordVerifier,
    password_hash::phc::{PasswordHash, SaltString},
};
use rusqlite::Connection;
use serde::Serialize;
use tauri::AppHandle;
use tauri_plugin_biometric::{AuthOptions, BiometricExt};

use crate::commands::CommandError;
use crate::crypt::NoteData;
use crate::db::{operations, schema::Common};

const FALLBACK_PIN_KEY: &str = "lock_fallback_pin";
const FALLBACK_PASSWORD_KEY: &str = "lock_fallback_password";
const RECOVERY_PIN_KEY: &str = "lock_recovery_pin";
const RECOVERY_PASSWORD_KEY: &str = "lock_recovery_password";
const BIOMETRIC_RECOVERY_PIN_KEY: &str = "lock_biometric_recovery_pin";
const BIOMETRIC_RECOVERY_PASSWORD_KEY: &str = "lock_biometric_recovery_password";

const ALL_KEYS: [&str; 6] = [
    FALLBACK_PIN_KEY,
    FALLBACK_PASSWORD_KEY,
    RECOVERY_PIN_KEY,
    RECOVERY_PASSWORD_KEY,
    BIOMETRIC_RECOVERY_PIN_KEY,
    BIOMETRIC_RECOVERY_PASSWORD_KEY,
];

pub const OPEN_LOCKED_ITEM_TITLE: &str = "Open locked item";
pub const OPEN_LOCKED_ITEM_CANCEL_TITLE: &str = "You will be unable to open the item if canceled";
const SETTINGS_CANCEL_TITLE: &str = "The lock settings will not be changed if canceled";

/// Describes how the frontend can satisfy a pending lock prompt.
#[derive(Debug, Serialize, Clone)]
pub struct LockChallenge {
    pub reason: String,
    pub primary: String,
    pub credential_type: String,
    pub biometric_available: bool,
    pub biometric_error: Option<String>,
    pub fallback_available: bool,
    pub fallback_credential_type: String,
    pub recovery_available: bool,
    pub recovery_credential_type: String,
    pub setup_required: bool,
}

/// Non-secret lock configuration exposed to the frontend.
#[derive(Debug, Serialize)]
pub struct LockSettings {
    pub biometric_available: bool,
    pub biometric_error: Option<String>,
    pub has_fallback_pin: bool,
    pub has_fallback_password: bool,
    pub has_recovery: bool,
    pub recovery_type: Option<String>,
    pub has_biometric_recovery: bool,
    pub biometric_recovery_type: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CredentialType {
    Pin,
    Password,
}

impl CredentialType {
    pub fn parse(value: &str) -> Result<Self, CommandError> {
        match value {
            "pin" => Ok(Self::Pin),
            "password" => Ok(Self::Password),
            other => Err(CommandError::invalid_input(format!(
                "Invalid credential type '{}': expected 'pin' or 'password'",
                other
            ))),
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Pin => "pin",
            Self::Password => "password",
        }
    }

    fn other(&self) -> Self {
        match self {
            Self::Pin => Self::Password,
            Self::Password => Self::Pin,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RecoveryScope {
    Fallback,
    Biometric,
}

impl RecoveryScope {
    pub fn parse(value: &str) -> Result<Self, CommandError> {
        match value {
            "fallback" => Ok(Self::Fallback),
            "biometric" => Ok(Self::Biometric),
            other => Err(CommandError::invalid_input(format!(
                "Invalid recovery scope '{}': expected 'fallback' or 'biometric'",
                other
            ))),
        }
    }
}

fn fallback_key(credential_type: CredentialType) -> &'static str {
    match credential_type {
        CredentialType::Pin => FALLBACK_PIN_KEY,
        CredentialType::Password => FALLBACK_PASSWORD_KEY,
    }
}

fn recovery_key(scope: RecoveryScope, credential_type: CredentialType) -> &'static str {
    match (scope, credential_type) {
        (RecoveryScope::Fallback, CredentialType::Pin) => RECOVERY_PIN_KEY,
        (RecoveryScope::Fallback, CredentialType::Password) => RECOVERY_PASSWORD_KEY,
        (RecoveryScope::Biometric, CredentialType::Pin) => BIOMETRIC_RECOVERY_PIN_KEY,
        (RecoveryScope::Biometric, CredentialType::Password) => BIOMETRIC_RECOVERY_PASSWORD_KEY,
    }
}

fn credential_type_label(pin: bool, password: bool) -> &'static str {
    match (pin, password) {
        (true, false) => "pin",
        (false, true) => "password",
        (true, true) => "either",
        (false, false) => "none",
    }
}

fn single_type_label(pin: bool, password: bool) -> Option<String> {
    match credential_type_label(pin, password) {
        "none" => None,
        other => Some(other.to_string()),
    }
}

/// Validates that a PIN is at least 4 ASCII digits.
pub fn validate_pin(pin: &str) -> Result<(), CommandError> {
    if pin.chars().count() < 4 {
        return Err(CommandError::invalid_input("PIN must be at least 4 digits"));
    }
    if !pin.chars().all(|c| c.is_ascii_digit()) {
        return Err(CommandError::invalid_input("PIN must contain digits only"));
    }
    Ok(())
}

/// Validates that a password is at least 4 characters long.
pub fn validate_password(password: &str) -> Result<(), CommandError> {
    if password.chars().count() < 4 {
        return Err(CommandError::invalid_input(
            "Password must be at least 4 characters",
        ));
    }
    Ok(())
}

/// Validates a credential against the rules for its type.
pub fn validate_credential(credential_type: &str, credential: &str) -> Result<(), CommandError> {
    match credential_type {
        "pin" => validate_pin(credential),
        "password" => validate_password(credential),
        other => Err(CommandError::invalid_input(format!(
            "Invalid credential type '{}': expected 'pin' or 'password'",
            other
        ))),
    }
}

/// Hashes a credential into an Argon2 PHC string with a fresh random salt.
pub fn hash_credential(credential: &str) -> anyhow::Result<String> {
    let salt = SaltString::generate();
    Argon2::default()
        .hash_password_with_salt(credential.as_bytes(), &salt.to_salt())
        .map(|hash| hash.to_string())
        .map_err(|e| anyhow::anyhow!("Failed to hash credential: {e}"))
}

/// Verifies a credential against a stored PHC hash in constant time.
pub fn verify_credential(credential: &str, hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(hash) else {
        return false;
    };
    Argon2::default()
        .verify_password(credential.as_bytes(), &parsed)
        .is_ok()
}

fn read_credential(conn: &Connection, key: &str) -> anyhow::Result<Option<String>> {
    Ok(Common::select(conn, key.to_string())?.map(|entry| entry.value))
}

fn write_credential(conn: &Connection, key: &str, value: &str) -> anyhow::Result<()> {
    match Common::select(conn, key.to_string())? {
        Some(mut common) => {
            common.value = value.to_string();
            common.update(conn)?;
        }
        None => {
            Common {
                key: key.to_string(),
                value: value.to_string(),
            }
            .insert(conn)?;
        }
    }
    Ok(())
}

fn delete_credential(conn: &Connection, key: &str) -> anyhow::Result<()> {
    Common::delete(conn, key.to_string())
}

pub fn has_credential(conn: &Connection, key: &str) -> anyhow::Result<bool> {
    Ok(read_credential(conn, key)?.is_some())
}

pub fn has_fallback(conn: &Connection) -> anyhow::Result<bool> {
    Ok(has_credential(conn, FALLBACK_PIN_KEY)? || has_credential(conn, FALLBACK_PASSWORD_KEY)?)
}

pub fn has_recovery(conn: &Connection) -> anyhow::Result<bool> {
    for key in [
        RECOVERY_PIN_KEY,
        RECOVERY_PASSWORD_KEY,
        BIOMETRIC_RECOVERY_PIN_KEY,
        BIOMETRIC_RECOVERY_PASSWORD_KEY,
    ] {
        if has_credential(conn, key)? {
            return Ok(true);
        }
    }
    Ok(false)
}

pub fn has_any_credential(conn: &Connection) -> anyhow::Result<bool> {
    Ok(has_fallback(conn)? || has_recovery(conn)?)
}

fn verify_against_keys(conn: &Connection, credential: &str, keys: &[&str]) -> anyhow::Result<bool> {
    for key in keys {
        if let Some(hash) = read_credential(conn, key)? {
            if verify_credential(credential, &hash) {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

/// Checks a credential against any configured fallback credential.
pub fn verify_fallback_credential(conn: &Connection, credential: &str) -> anyhow::Result<bool> {
    verify_against_keys(conn, credential, &[FALLBACK_PIN_KEY, FALLBACK_PASSWORD_KEY])
}

/// Checks a credential against any configured recovery credential in either scope.
pub fn verify_recovery_credential(conn: &Connection, credential: &str) -> anyhow::Result<bool> {
    verify_against_keys(
        conn,
        credential,
        &[
            RECOVERY_PIN_KEY,
            RECOVERY_PASSWORD_KEY,
            BIOMETRIC_RECOVERY_PIN_KEY,
            BIOMETRIC_RECOVERY_PASSWORD_KEY,
        ],
    )
}

/// Checks a credential against every configured fallback and recovery credential.
pub fn verify_any_credential(conn: &Connection, credential: &str) -> anyhow::Result<bool> {
    verify_against_keys(conn, credential, &ALL_KEYS)
}

fn reject_recovery_matching_fallback(
    conn: &Connection,
    recovery: &str,
    pending_fallback: Option<&str>,
    skip: Option<CredentialType>,
) -> Result<(), CommandError> {
    let conflict = || {
        CommandError::invalid_input("Recovery credential must differ from the fallback credential")
    };
    if pending_fallback.is_some_and(|pending| pending == recovery) {
        return Err(conflict());
    }
    for credential_type in [CredentialType::Pin, CredentialType::Password] {
        if Some(credential_type) == skip {
            continue;
        }
        if let Some(hash) = read_credential(conn, fallback_key(credential_type))? {
            if verify_credential(recovery, &hash) {
                return Err(conflict());
            }
        }
    }
    Ok(())
}

fn store_fallback(
    conn: &Connection,
    credential_type: CredentialType,
    credential: &str,
) -> Result<(), CommandError> {
    let hash = hash_credential(credential)?;
    write_credential(conn, fallback_key(credential_type), &hash)?;
    Ok(())
}

fn store_recovery(
    conn: &Connection,
    scope: RecoveryScope,
    credential_type: CredentialType,
    credential: &str,
) -> Result<(), CommandError> {
    let hash = hash_credential(credential)?;
    write_credential(conn, recovery_key(scope, credential_type), &hash)?;
    delete_credential(conn, recovery_key(scope, credential_type.other()))?;
    Ok(())
}

/// Validates and persists a fallback credential plus the required fallback-scope recovery credential.
pub fn configure_fallback_with_recovery(
    conn: &Connection,
    credential_type: CredentialType,
    credential: &str,
    recovery_type: CredentialType,
    recovery: &str,
) -> Result<(), CommandError> {
    validate_credential(credential_type.as_str(), credential)?;
    validate_credential(recovery_type.as_str(), recovery)?;
    reject_recovery_matching_fallback(conn, recovery, Some(credential), Some(credential_type))?;
    store_fallback(conn, credential_type, credential)?;
    store_recovery(conn, RecoveryScope::Fallback, recovery_type, recovery)
}

/// Validates and persists a recovery credential for the given scope.
pub fn configure_recovery(
    conn: &Connection,
    scope: RecoveryScope,
    credential_type: CredentialType,
    credential: &str,
) -> Result<(), CommandError> {
    validate_credential(credential_type.as_str(), credential)?;
    reject_recovery_matching_fallback(conn, credential, None, None)?;
    store_recovery(conn, scope, credential_type, credential)
}

pub fn delete_fallback(conn: &Connection, credential_type: CredentialType) -> anyhow::Result<()> {
    delete_credential(conn, fallback_key(credential_type))
}

pub fn delete_recovery(conn: &Connection, scope: RecoveryScope) -> anyhow::Result<()> {
    for credential_type in [CredentialType::Pin, CredentialType::Password] {
        delete_credential(conn, recovery_key(scope, credential_type))?;
    }
    Ok(())
}

#[derive(Debug, Clone)]
pub struct BiometricStatusInfo {
    pub is_available: bool,
    pub error: Option<String>,
}

pub trait BiometricProvider {
    fn status(&self) -> BiometricStatusInfo;
    fn authenticate(&self, title: &str, cancel_title: &str) -> Result<(), String>;
}

/// Biometric provider backed by the Tauri plugin.
pub struct TauriBiometricProvider {
    pub handle: AppHandle,
}

impl BiometricProvider for TauriBiometricProvider {
    fn status(&self) -> BiometricStatusInfo {
        match self.handle.biometric().status() {
            Ok(status) => BiometricStatusInfo {
                is_available: status.is_available,
                error: status.error,
            },
            Err(e) => BiometricStatusInfo {
                is_available: false,
                error: Some(e.to_string()),
            },
        }
    }

    fn authenticate(&self, title: &str, cancel_title: &str) -> Result<(), String> {
        let reason = format!("Authenticate to {}", title.to_lowercase());
        let options = AuthOptions {
            allow_device_credential: true,
            cancel_title: Some(cancel_title.to_string()),
            fallback_title: Some("Authentication failed".to_string()),
            title: Some(title.to_string()),
            subtitle: None,
            confirmation_required: Some(false),
            data_to_encrypt: None,
            data_to_decrypt: None,
        };

        self.handle
            .biometric()
            .authenticate(reason, options)
            .map_err(|e| e.to_string())
    }
}

fn build_challenge(
    conn: &Connection,
    reason: &str,
    biometric_status: BiometricStatusInfo,
    primary: &str,
) -> Result<LockChallenge, CommandError> {
    let fallback_pin = has_credential(conn, FALLBACK_PIN_KEY)?;
    let fallback_password = has_credential(conn, FALLBACK_PASSWORD_KEY)?;
    let fallback_available = fallback_pin || fallback_password;
    let fallback_credential_type =
        credential_type_label(fallback_pin, fallback_password).to_string();

    let recovery_pin = has_credential(conn, RECOVERY_PIN_KEY)?
        || has_credential(conn, BIOMETRIC_RECOVERY_PIN_KEY)?;
    let recovery_password = has_credential(conn, RECOVERY_PASSWORD_KEY)?
        || has_credential(conn, BIOMETRIC_RECOVERY_PASSWORD_KEY)?;
    let recovery_available = recovery_pin || recovery_password;
    let recovery_credential_type =
        credential_type_label(recovery_pin, recovery_password).to_string();

    let credential_type = match primary {
        "fallback" => fallback_credential_type.clone(),
        "recovery" => recovery_credential_type.clone(),
        _ => "none".to_string(),
    };

    let setup_required =
        !biometric_status.is_available && !fallback_available && !recovery_available;

    Ok(LockChallenge {
        reason: reason.to_string(),
        primary: primary.to_string(),
        credential_type,
        biometric_available: biometric_status.is_available,
        biometric_error: biometric_status.error,
        fallback_available,
        fallback_credential_type,
        recovery_available,
        recovery_credential_type,
        setup_required,
    })
}

/// Authenticates an unlock attempt, either with a supplied credential or via biometrics.
pub fn authorize_unlock(
    conn: &Connection,
    biometric: &dyn BiometricProvider,
    title: &str,
    cancel_title: &str,
    credential: Option<&str>,
    credential_mode: Option<&str>,
) -> Result<(), CommandError> {
    if let Some(credential) = credential {
        let mode = credential_mode.ok_or_else(|| {
            CommandError::invalid_input("credential_mode is required when a credential is provided")
        })?;
        let valid = match mode {
            "fallback" => verify_fallback_credential(conn, credential)?,
            "recovery" => verify_recovery_credential(conn, credential)?,
            other => {
                return Err(CommandError::invalid_input(format!(
                    "Invalid credential mode '{}': expected 'fallback' or 'recovery'",
                    other
                )));
            }
        };
        if valid {
            return Ok(());
        }
        return Err(CommandError::unauthorized("Incorrect PIN or password"));
    }

    let mut status = biometric.status();
    if status.is_available {
        match biometric.authenticate(title, cancel_title) {
            Ok(()) => return Ok(()),
            Err(e) => status.error = Some(e),
        }
    }

    if has_fallback(conn)? {
        let challenge = build_challenge(conn, title, status, "fallback")?;
        return Err(CommandError::lock_required(
            "Authentication required",
            challenge,
        ));
    }
    if has_recovery(conn)? {
        let challenge = build_challenge(conn, title, status, "recovery")?;
        return Err(CommandError::lock_required(
            "Authentication required",
            challenge,
        ));
    }
    if !status.is_available {
        let challenge = build_challenge(conn, title, status, "none")?;
        return Err(CommandError::lock_required(
            "Lock credentials must be configured",
            challenge,
        ));
    }

    Err(CommandError::unauthorized(
        status
            .error
            .unwrap_or_else(|| "Authentication failed".to_string()),
    ))
}

/// Authenticates a lock settings change when at least one credential is configured.
pub fn authorize_settings_change(
    conn: &Connection,
    biometric: &dyn BiometricProvider,
    reason: &str,
    credential: Option<&str>,
) -> Result<(), CommandError> {
    if let Some(credential) = credential {
        if verify_any_credential(conn, credential)? {
            return Ok(());
        }
        return Err(CommandError::unauthorized("Incorrect PIN or password"));
    }

    let mut status = biometric.status();
    if status.is_available {
        match biometric.authenticate(reason, SETTINGS_CANCEL_TITLE) {
            Ok(()) => return Ok(()),
            Err(e) => status.error = Some(e),
        }
    }

    let primary = if has_fallback(conn)? {
        "fallback"
    } else if has_recovery(conn)? {
        "recovery"
    } else {
        "none"
    };
    let challenge = build_challenge(conn, reason, status, primary)?;
    Err(CommandError::lock_required(
        "Authentication required",
        challenge,
    ))
}

/// Skips settings auth only when no credential at all is configured yet.
pub fn authorize_credential_change(
    conn: &Connection,
    biometric: &dyn BiometricProvider,
    reason: &str,
    current_credential: Option<&str>,
) -> Result<(), CommandError> {
    if !has_any_credential(conn)? {
        return Ok(());
    }
    authorize_settings_change(conn, biometric, reason, current_credential)
}

/// Requires unlock auth only when `note` is locked directly or through an ancestor folder.
pub fn authorize_note_access(
    conn: &Connection,
    note: &NoteData,
    mek: Key<Aes256Gcm>,
    biometric: &dyn BiometricProvider,
    credential: Option<&str>,
    credential_mode: Option<&str>,
) -> Result<(), CommandError> {
    if !operations::is_effectively_locked(conn, note, mek)? {
        return Ok(());
    }
    authorize_unlock(
        conn,
        biometric,
        OPEN_LOCKED_ITEM_TITLE,
        OPEN_LOCKED_ITEM_CANCEL_TITLE,
        credential,
        credential_mode,
    )
}

/// Builds the non-secret lock settings snapshot, querying biometric status live.
pub fn lock_settings(
    conn: &Connection,
    biometric: &dyn BiometricProvider,
) -> Result<LockSettings, CommandError> {
    let status = biometric.status();

    let has_fallback_pin = has_credential(conn, FALLBACK_PIN_KEY)?;
    let has_fallback_password = has_credential(conn, FALLBACK_PASSWORD_KEY)?;
    let recovery_pin = has_credential(conn, RECOVERY_PIN_KEY)?;
    let recovery_password = has_credential(conn, RECOVERY_PASSWORD_KEY)?;
    let biometric_recovery_pin = has_credential(conn, BIOMETRIC_RECOVERY_PIN_KEY)?;
    let biometric_recovery_password = has_credential(conn, BIOMETRIC_RECOVERY_PASSWORD_KEY)?;

    Ok(LockSettings {
        biometric_available: status.is_available,
        biometric_error: status.error,
        has_fallback_pin,
        has_fallback_password,
        has_recovery: recovery_pin || recovery_password,
        recovery_type: single_type_label(recovery_pin, recovery_password),
        has_biometric_recovery: biometric_recovery_pin || biometric_recovery_password,
        biometric_recovery_type: single_type_label(
            biometric_recovery_pin,
            biometric_recovery_password,
        ),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};

    use aes_gcm::aead::Generate;
    use rusqlite::Connection;

    use crate::commands::ErrorKind;
    use crate::db::schema::{Note, Workspace};

    struct FakeBiometric {
        available: Cell<bool>,
        status_error: RefCell<Option<String>>,
        auth_error: RefCell<Option<String>>,
        status_calls: Cell<usize>,
        auth_calls: Cell<usize>,
    }

    impl FakeBiometric {
        fn new(available: bool, status_error: Option<&str>, auth_error: Option<&str>) -> Self {
            Self {
                available: Cell::new(available),
                status_error: RefCell::new(status_error.map(str::to_string)),
                auth_error: RefCell::new(auth_error.map(str::to_string)),
                status_calls: Cell::new(0),
                auth_calls: Cell::new(0),
            }
        }

        fn unavailable() -> Self {
            Self::new(false, Some("not available"), None)
        }

        fn available() -> Self {
            Self::new(true, None, None)
        }

        fn available_failing(error: &str) -> Self {
            Self::new(true, None, Some(error))
        }
    }

    impl BiometricProvider for FakeBiometric {
        fn status(&self) -> BiometricStatusInfo {
            self.status_calls.set(self.status_calls.get() + 1);
            BiometricStatusInfo {
                is_available: self.available.get(),
                error: self.status_error.borrow().clone(),
            }
        }

        fn authenticate(&self, _title: &str, _cancel_title: &str) -> Result<(), String> {
            self.auth_calls.set(self.auth_calls.get() + 1);
            match self.auth_error.borrow().as_ref() {
                Some(error) => Err(error.clone()),
                None => Ok(()),
            }
        }
    }

    fn open_db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        Note::create(&conn).unwrap();
        Workspace::create(&conn).unwrap();
        Common::create(&conn).unwrap();
        conn
    }

    fn mek() -> Key<Aes256Gcm> {
        Key::<Aes256Gcm>::generate()
    }

    fn assert_lock_required(err: CommandError) -> LockChallenge {
        assert!(
            matches!(err.kind, ErrorKind::LockRequired),
            "expected lock_required, got {:?}",
            err.kind
        );
        err.lock.expect("lock_required must carry a challenge")
    }

    #[test]
    fn pin_validation_enforces_digits_and_min_length() {
        assert!(validate_pin("1234").is_ok());
        assert!(validate_pin("1234567890123456789012345").is_ok());
        assert!(validate_pin("").is_err());
        assert!(validate_pin("123").is_err());
        assert!(validate_pin("12a4").is_err());
        assert!(validate_pin(" 1234").is_err());
        assert!(validate_pin("١٢٣٤").is_err());
    }

    #[test]
    fn password_validation_counts_chars_and_allows_unicode() {
        assert!(validate_password("abcd").is_ok());
        assert!(validate_password("päss").is_ok());
        assert!(validate_password("a b!").is_ok());
        assert!(validate_password("").is_err());
        assert!(validate_password("abc").is_err());
        assert!(validate_password("ééé").is_err());
        assert!(validate_password("éééé").is_ok());
    }

    #[test]
    fn validate_credential_rejects_unknown_type() {
        let err = validate_credential("secret", "1234").unwrap_err();
        assert!(matches!(err.kind, ErrorKind::InvalidInput));
    }

    #[test]
    fn hash_is_salted_phc_and_verifies() {
        let hash = hash_credential("1234").unwrap();
        assert_ne!(hash, "1234");
        assert!(PasswordHash::new(&hash).is_ok());
        assert!(verify_credential("1234", &hash));
        assert!(!verify_credential("1235", &hash));
        let other = hash_credential("1234").unwrap();
        assert_ne!(hash, other);
        assert!(verify_credential("1234", &other));
    }

    #[test]
    fn first_time_setup_persists_fallback_and_recovery_hashes() {
        let conn = open_db();
        let bio = FakeBiometric::available();
        assert!(!has_any_credential(&conn).unwrap());

        authorize_credential_change(&conn, &bio, "Change lock settings", None).unwrap();
        assert_eq!(bio.status_calls.get(), 0);
        assert_eq!(bio.auth_calls.get(), 0);

        configure_fallback_with_recovery(
            &conn,
            CredentialType::Pin,
            "1234",
            CredentialType::Password,
            "recovery-pass",
        )
        .unwrap();

        assert!(has_fallback(&conn).unwrap());
        assert!(has_recovery(&conn).unwrap());
        assert!(verify_fallback_credential(&conn, "1234").unwrap());
        assert!(!verify_fallback_credential(&conn, "0000").unwrap());
        assert!(verify_recovery_credential(&conn, "recovery-pass").unwrap());

        let fallback = Common::select(&conn, FALLBACK_PIN_KEY.to_string())
            .unwrap()
            .unwrap()
            .value;
        assert_ne!(fallback, "1234");
        assert!(fallback.starts_with("$argon2"));
        let recovery = Common::select(&conn, RECOVERY_PASSWORD_KEY.to_string())
            .unwrap()
            .unwrap()
            .value;
        assert_ne!(recovery, "recovery-pass");
        assert!(recovery.starts_with("$argon2"));
    }

    #[test]
    fn lock_settings_reports_metadata_without_secrets() {
        let conn = open_db();
        let bio = FakeBiometric::unavailable();
        configure_fallback_with_recovery(
            &conn,
            CredentialType::Pin,
            "1234",
            CredentialType::Pin,
            "4321",
        )
        .unwrap();
        configure_recovery(
            &conn,
            RecoveryScope::Biometric,
            CredentialType::Password,
            "bio-pass",
        )
        .unwrap();

        let settings = lock_settings(&conn, &bio).unwrap();
        assert!(!settings.biometric_available);
        assert_eq!(settings.biometric_error.as_deref(), Some("not available"));
        assert!(settings.has_fallback_pin);
        assert!(!settings.has_fallback_password);
        assert!(settings.has_recovery);
        assert_eq!(settings.recovery_type.as_deref(), Some("pin"));
        assert!(settings.has_biometric_recovery);
        assert_eq!(
            settings.biometric_recovery_type.as_deref(),
            Some("password")
        );

        let json = serde_json::to_string(&settings).unwrap();
        assert!(!json.contains("1234"));
        assert!(!json.contains("4321"));
        assert!(!json.contains("bio-pass"));
        assert!(!json.contains("$argon2"));
    }

    #[test]
    fn setting_recovery_type_deletes_other_type_for_scope() {
        let conn = open_db();
        configure_recovery(&conn, RecoveryScope::Fallback, CredentialType::Pin, "1234").unwrap();
        assert!(has_credential(&conn, RECOVERY_PIN_KEY).unwrap());
        configure_recovery(
            &conn,
            RecoveryScope::Fallback,
            CredentialType::Password,
            "pass1234",
        )
        .unwrap();
        assert!(!has_credential(&conn, RECOVERY_PIN_KEY).unwrap());
        assert!(has_credential(&conn, RECOVERY_PASSWORD_KEY).unwrap());

        configure_recovery(&conn, RecoveryScope::Biometric, CredentialType::Pin, "9876").unwrap();
        configure_recovery(
            &conn,
            RecoveryScope::Biometric,
            CredentialType::Password,
            "biopass",
        )
        .unwrap();
        assert!(!has_credential(&conn, BIOMETRIC_RECOVERY_PIN_KEY).unwrap());
        assert!(has_credential(&conn, BIOMETRIC_RECOVERY_PASSWORD_KEY).unwrap());
    }

    #[test]
    fn recovery_must_differ_from_fallback() {
        let conn = open_db();
        let err = configure_fallback_with_recovery(
            &conn,
            CredentialType::Pin,
            "1234",
            CredentialType::Pin,
            "1234",
        )
        .unwrap_err();
        assert!(matches!(err.kind, ErrorKind::InvalidInput));
        assert!(!has_any_credential(&conn).unwrap());

        configure_fallback_with_recovery(
            &conn,
            CredentialType::Pin,
            "1234",
            CredentialType::Password,
            "recovery-pass",
        )
        .unwrap();
        let err = configure_fallback_with_recovery(
            &conn,
            CredentialType::Password,
            "pass1234",
            CredentialType::Password,
            "1234",
        )
        .unwrap_err();
        assert!(matches!(err.kind, ErrorKind::InvalidInput));
        let err = configure_fallback_with_recovery(
            &conn,
            CredentialType::Password,
            "pass1234",
            CredentialType::Password,
            "pass1234",
        )
        .unwrap_err();
        assert!(matches!(err.kind, ErrorKind::InvalidInput));
        let err = configure_recovery(
            &conn,
            RecoveryScope::Fallback,
            CredentialType::Password,
            "1234",
        )
        .unwrap_err();
        assert!(matches!(err.kind, ErrorKind::InvalidInput));
    }

    #[test]
    fn settings_change_requires_auth_once_configured() {
        let conn = open_db();
        configure_fallback_with_recovery(
            &conn,
            CredentialType::Pin,
            "1234",
            CredentialType::Pin,
            "4321",
        )
        .unwrap();

        let bio_unavailable = FakeBiometric::unavailable();
        let challenge = assert_lock_required(
            authorize_credential_change(&conn, &bio_unavailable, "Change lock settings", None)
                .unwrap_err(),
        );
        assert_eq!(challenge.reason, "Change lock settings");
        assert_eq!(challenge.primary, "fallback");
        assert_eq!(challenge.credential_type, "pin");
        assert!(challenge.fallback_available);
        assert!(challenge.recovery_available);
        assert!(!challenge.setup_required);
        assert!(!challenge.biometric_available);

        let bio_failing = FakeBiometric::available_failing("user canceled");
        let challenge = assert_lock_required(
            authorize_credential_change(&conn, &bio_failing, "Change lock settings", None)
                .unwrap_err(),
        );
        assert_eq!(challenge.primary, "fallback");
        assert!(challenge.biometric_available);
        assert_eq!(bio_failing.auth_calls.get(), 1);

        let bio_ok = FakeBiometric::available();
        authorize_credential_change(&conn, &bio_ok, "Change lock settings", None).unwrap();
        assert_eq!(bio_ok.auth_calls.get(), 1);

        let err = authorize_credential_change(
            &conn,
            &bio_unavailable,
            "Change lock settings",
            Some("0000"),
        )
        .unwrap_err();
        assert!(matches!(err.kind, ErrorKind::Unauthorized));
        authorize_credential_change(
            &conn,
            &bio_unavailable,
            "Change lock settings",
            Some("1234"),
        )
        .unwrap();
        authorize_credential_change(
            &conn,
            &bio_unavailable,
            "Change lock settings",
            Some("4321"),
        )
        .unwrap();

        let challenge = assert_lock_required(
            authorize_credential_change(&conn, &bio_unavailable, "Remove lock credential", None)
                .unwrap_err(),
        );
        assert_eq!(challenge.reason, "Remove lock credential");
        authorize_credential_change(
            &conn,
            &bio_unavailable,
            "Remove lock credential",
            Some("4321"),
        )
        .unwrap();
        delete_fallback(&conn, CredentialType::Pin).unwrap();
        assert!(!has_fallback(&conn).unwrap());
        delete_fallback(&conn, CredentialType::Pin).unwrap();
    }

    #[test]
    fn unlock_challenge_prefers_fallback_then_recovery() {
        let conn = open_db();
        let bio = FakeBiometric::unavailable();

        configure_recovery(
            &conn,
            RecoveryScope::Biometric,
            CredentialType::Password,
            "bio-recovery",
        )
        .unwrap();
        let challenge = assert_lock_required(
            authorize_unlock(&conn, &bio, "Open locked item", "cancel", None, None).unwrap_err(),
        );
        assert_eq!(challenge.primary, "recovery");
        assert_eq!(challenge.credential_type, "password");
        assert!(challenge.recovery_available);
        assert!(!challenge.fallback_available);
        assert_eq!(challenge.recovery_credential_type, "password");
        assert!(!challenge.setup_required);

        configure_fallback_with_recovery(
            &conn,
            CredentialType::Pin,
            "1234",
            CredentialType::Pin,
            "4321",
        )
        .unwrap();
        let challenge = assert_lock_required(
            authorize_unlock(&conn, &bio, "Unlock item", "cancel", None, None).unwrap_err(),
        );
        assert_eq!(challenge.reason, "Unlock item");
        assert_eq!(challenge.primary, "fallback");
        assert_eq!(challenge.credential_type, "pin");
        assert_eq!(challenge.fallback_credential_type, "pin");
        assert_eq!(challenge.recovery_credential_type, "either");
    }

    #[test]
    fn unlock_credential_modes_verify_expected_store() {
        let conn = open_db();
        let bio = FakeBiometric::unavailable();
        configure_fallback_with_recovery(
            &conn,
            CredentialType::Pin,
            "1234",
            CredentialType::Password,
            "recovery-pass",
        )
        .unwrap();
        configure_recovery(&conn, RecoveryScope::Biometric, CredentialType::Pin, "9876").unwrap();

        authorize_unlock(
            &conn,
            &bio,
            "Open",
            "cancel",
            Some("1234"),
            Some("fallback"),
        )
        .unwrap();
        authorize_unlock(
            &conn,
            &bio,
            "Open",
            "cancel",
            Some("recovery-pass"),
            Some("recovery"),
        )
        .unwrap();
        authorize_unlock(
            &conn,
            &bio,
            "Open",
            "cancel",
            Some("9876"),
            Some("recovery"),
        )
        .unwrap();

        let err = authorize_unlock(
            &conn,
            &bio,
            "Open",
            "cancel",
            Some("0000"),
            Some("fallback"),
        )
        .unwrap_err();
        assert!(matches!(err.kind, ErrorKind::Unauthorized));
        let err = authorize_unlock(
            &conn,
            &bio,
            "Open",
            "cancel",
            Some("1234"),
            Some("recovery"),
        )
        .unwrap_err();
        assert!(matches!(err.kind, ErrorKind::Unauthorized));
        let err = authorize_unlock(&conn, &bio, "Open", "cancel", Some("1234"), None).unwrap_err();
        assert!(matches!(err.kind, ErrorKind::InvalidInput));
        let err = authorize_unlock(&conn, &bio, "Open", "cancel", Some("1234"), Some("nope"))
            .unwrap_err();
        assert!(matches!(err.kind, ErrorKind::InvalidInput));
        assert_eq!(bio.auth_calls.get(), 0);
    }

    #[test]
    fn unlock_biometric_status_is_checked_live() {
        let conn = open_db();
        configure_fallback_with_recovery(
            &conn,
            CredentialType::Pin,
            "1234",
            CredentialType::Pin,
            "4321",
        )
        .unwrap();

        let bio = FakeBiometric::new(true, None, Some("user canceled"));
        let challenge = assert_lock_required(
            authorize_unlock(&conn, &bio, "Open locked item", "cancel", None, None).unwrap_err(),
        );
        assert!(challenge.biometric_available);
        assert_eq!(challenge.biometric_error.as_deref(), Some("user canceled"));
        assert_eq!(challenge.primary, "fallback");
        assert_eq!(bio.status_calls.get(), 1);
        assert_eq!(bio.auth_calls.get(), 1);

        bio.auth_error.replace(None);
        authorize_unlock(&conn, &bio, "Open locked item", "cancel", None, None).unwrap();
        assert_eq!(bio.status_calls.get(), 2);
        assert_eq!(bio.auth_calls.get(), 2);

        bio.available.set(false);
        bio.status_error.replace(Some("no hardware".to_string()));
        let challenge = assert_lock_required(
            authorize_unlock(&conn, &bio, "Open locked item", "cancel", None, None).unwrap_err(),
        );
        assert!(!challenge.biometric_available);
        assert_eq!(challenge.biometric_error.as_deref(), Some("no hardware"));
        assert_eq!(bio.status_calls.get(), 3);
        assert_eq!(bio.auth_calls.get(), 2);
    }

    #[test]
    fn unlock_without_any_credential_reports_setup_or_unauthorized() {
        let conn = open_db();

        let unavailable = FakeBiometric::unavailable();
        let challenge = assert_lock_required(
            authorize_unlock(
                &conn,
                &unavailable,
                "Open locked item",
                "cancel",
                None,
                None,
            )
            .unwrap_err(),
        );
        assert_eq!(challenge.primary, "none");
        assert_eq!(challenge.credential_type, "none");
        assert!(challenge.setup_required);
        assert!(!challenge.fallback_available);
        assert!(!challenge.recovery_available);

        let failing = FakeBiometric::available_failing("biometric rejected");
        let err = authorize_unlock(&conn, &failing, "Open locked item", "cancel", None, None)
            .unwrap_err();
        assert!(matches!(err.kind, ErrorKind::Unauthorized));
        assert_eq!(err.message, "biometric rejected");

        let ok = FakeBiometric::available();
        authorize_unlock(&conn, &ok, "Open locked item", "cancel", None, None).unwrap();
    }

    #[test]
    fn locked_folder_requires_unlock_for_child_note() {
        let conn = open_db();
        let key = mek();

        let workspace = Workspace {
            id: 0,
            workspace_name: "ws".to_string(),
            username: None,
            master_encryption_key: key,
            salt_recovery_data: "salt".to_string(),
            mek_recovery_nonce: vec![],
            encrypted_mek_recovery: vec![],
            token: None,
            instance: None,
            last_sync_at: 0,
            latest_note_id: None,
        };
        workspace.insert(&conn).unwrap();
        let workspace_id = conn.last_insert_rowid() as u32;

        let folder_id =
            operations::create_note(&conn, workspace_id, "folder".to_string(), None, true, key)
                .unwrap();
        let mut folder = operations::get_note(&conn, folder_id.clone(), key).unwrap();
        folder.locked = true;
        operations::update_note(&conn, folder, key).unwrap();
        let child_id = operations::create_note(
            &conn,
            workspace_id,
            "child".to_string(),
            Some(folder_id),
            false,
            key,
        )
        .unwrap();
        let child = operations::get_note(&conn, child_id, key).unwrap();

        assert!(operations::is_effectively_locked(&conn, &child, key).unwrap());

        let bio = FakeBiometric::unavailable();
        let challenge = assert_lock_required(
            authorize_note_access(&conn, &child, key, &bio, None, None).unwrap_err(),
        );
        assert_eq!(challenge.reason, "Open locked item");
        assert_eq!(challenge.primary, "none");
        assert!(challenge.setup_required);

        configure_fallback_with_recovery(
            &conn,
            CredentialType::Pin,
            "1234",
            CredentialType::Pin,
            "4321",
        )
        .unwrap();

        let challenge = assert_lock_required(
            authorize_note_access(&conn, &child, key, &bio, None, None).unwrap_err(),
        );
        assert_eq!(challenge.primary, "fallback");
        assert_eq!(challenge.credential_type, "pin");

        let err = authorize_note_access(&conn, &child, key, &bio, Some("0000"), Some("fallback"))
            .unwrap_err();
        assert!(matches!(err.kind, ErrorKind::Unauthorized));
        authorize_note_access(&conn, &child, key, &bio, Some("1234"), Some("fallback")).unwrap();

        let open_id =
            operations::create_note(&conn, workspace_id, "open".to_string(), None, false, key)
                .unwrap();
        let open_note = operations::get_note(&conn, open_id, key).unwrap();
        authorize_note_access(&conn, &open_note, key, &bio, None, None).unwrap();
    }
}
