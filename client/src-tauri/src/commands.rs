use anyhow::Context;
use chrono::Local;
use shared::{ProtocolMismatch, SelectNoteParams, SentNotes};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::Mutex;

use serde::Serialize;
use tauri_plugin_log::log::{debug, error, trace};
use uuid::Uuid;

use crate::crypt::NoteData;
use crate::db;
use crate::db::schema::{Note, Workspace};
use crate::lock::{
    self, CredentialType, LockChallenge, LockSettings, RecoveryScope, TauriBiometricProvider,
};
use crate::{AppState, crypt, sync};

/// Categorises errors so the frontend can react appropriately.
#[derive(Debug, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorKind {
    /// Unexpected failure (crypto, DB, encoding, etc.).
    Internal,
    /// The requested resource does not exist.
    NotFound,
    /// No workspace is loaded, the user is not logged in or authentication failed.
    Unauthorized,
    /// Could not reach the server.
    Network,
    /// The caller supplied an invalid value (bad UUID, empty name, etc.).
    InvalidInput,
    /// The client and server protocol versions are incompatible.
    UpgradeRequired,
    /// A lock prompt must be completed by the frontend (fallback, recovery or setup).
    LockRequired,
}

/// Serialisable error returned to the frontend by every command.
#[derive(Debug, Serialize)]
pub struct CommandError {
    pub kind: ErrorKind,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lock: Option<LockChallenge>,
}

impl CommandError {
    /// No workspace loaded or user not authenticated.
    pub fn unauthorized(msg: impl Into<String> + Clone) -> Self {
        error!("Unauthorized: {}", msg.clone().into());
        CommandError {
            kind: ErrorKind::Unauthorized,
            message: msg.into(),
            lock: None,
        }
    }

    /// The requested note or workspace does not exist.
    pub fn not_found(msg: impl Into<String> + Clone) -> Self {
        error!("NotFound: {}", msg.clone().into());
        CommandError {
            kind: ErrorKind::NotFound,
            message: msg.into(),
            lock: None,
        }
    }

    /// The caller supplied a value that failed basic validation (e.g. bad UUID).
    pub fn invalid_input(msg: impl Into<String> + Clone) -> Self {
        error!("InvalidInput: {}", msg.clone().into());
        CommandError {
            kind: ErrorKind::InvalidInput,
            message: msg.into(),
            lock: None,
        }
    }

    /// The frontend must complete a lock challenge before the command can continue.
    pub fn lock_required(msg: impl Into<String> + Clone, challenge: LockChallenge) -> Self {
        error!("LockRequired: {}", msg.clone().into());
        CommandError {
            kind: ErrorKind::LockRequired,
            message: msg.into(),
            lock: Some(challenge),
        }
    }
}

impl From<anyhow::Error> for CommandError {
    fn from(err: anyhow::Error) -> Self {
        let kind = if err.downcast_ref::<ProtocolMismatch>().is_some() {
            ErrorKind::UpgradeRequired
        } else if err.downcast_ref::<reqwest::Error>().is_some() {
            ErrorKind::Network
        } else {
            ErrorKind::Internal
        };

        error!("{:?}: {:#}", kind, err);
        CommandError {
            kind,
            message: format!("{:#}", err),
            lock: None,
        }
    }
}

/// Workspace data safe to expose to the frontend (MEK and credentials are omitted).
#[derive(Debug, Serialize)]
pub struct FilteredWorkspace {
    pub id: u32,
    pub workspace_name: String,
}

impl From<Workspace> for FilteredWorkspace {
    fn from(workspace: Workspace) -> Self {
        FilteredWorkspace {
            id: workspace.id,
            workspace_name: workspace.workspace_name,
        }
    }
}

/// Decrypted note metadata returned by `get_all_notes_metadata` (no content).
#[derive(Debug, Serialize)]
pub struct NoteMetadata {
    pub id: String,
    pub title: String,
    pub parent_id: Option<String>,
    pub is_folder: bool,
    pub folder_open: bool,
    pub pinned: bool,
    pub updated_at: i64,
    pub deleted: bool,
    pub locked: bool,
}

impl NoteMetadata {
    /// Decrypts a raw DB note into its metadata using the workspace MEK.
    /// Converts `updated_at` from Unix seconds to milliseconds for the frontend.
    pub fn from_note(note: Note, key: &aes_gcm::Key<aes_gcm::Aes256Gcm>) -> anyhow::Result<Self> {
        let metadata_plaintext = crypt::decrypt_data(&note.metadata, &note.metadata_nonce, key)
            .context("Failed to decrypt note metadata")?;
        let metadata: crypt::NoteMetadata =
            serde_json::from_slice(&metadata_plaintext).context("Failed to parse note metadata")?;

        Ok(NoteMetadata {
            id: note.uuid,
            title: metadata.title,
            parent_id: metadata.parent_id,
            is_folder: metadata.is_folder,
            folder_open: metadata.folder_open,
            pinned: metadata.pinned,
            updated_at: note.updated_at * 1000,
            deleted: note.deleted,
            locked: metadata.locked,
        })
    }
}

/// Response type for get_note command.
/// Converts updated_at from Unix seconds (DB) to milliseconds (JS/TS) at the boundary.
#[derive(Debug, Serialize, Clone)]
pub struct NoteResponse {
    pub id: String,
    pub title: String,
    pub parent_id: Option<String>,
    pub is_folder: bool,
    pub folder_open: bool,
    pub pinned: bool,
    pub content: String,
    pub updated_at: i64,
    pub deleted: bool,
    pub locked: bool,
}

impl From<NoteData> for NoteResponse {
    fn from(note: NoteData) -> Self {
        NoteResponse {
            id: note.id,
            title: note.title,
            parent_id: note.parent_id,
            is_folder: note.is_folder,
            folder_open: note.folder_open,
            pinned: note.pinned,
            content: note.content,
            updated_at: note.updated_at * 1000, // Unix seconds → ms for JS/TS
            deleted: note.deleted,
            locked: note.locked,
        }
    }
}

/// Loads the previously logged workspace into the app state on startup.
#[tauri::command(rename_all = "snake_case")]
pub async fn init(state: State<'_, Mutex<AppState>>) -> Result<(), CommandError> {
    let mut state = state.lock().await;

    let workspace = {
        let conn = state.database.lock().await;
        db::operations::get_logged_workspace(&conn)?
    };

    state.workspace = workspace;

    Ok(())
}

/// Creates a new note with an empty body and returns its UUID.
#[tauri::command(rename_all = "snake_case")]
pub async fn create_note(
    state: State<'_, Mutex<AppState>>,
    title: String,
    parent_id: Option<String>,
) -> Result<String, CommandError> {
    let state = state.lock().await;
    let conn = state.database.lock().await;

    let workspace = state
        .workspace
        .clone()
        .ok_or_else(|| CommandError::unauthorized("No workspace is loaded"))?;

    let note_uuid = db::operations::create_note(
        &conn,
        workspace.id,
        title,
        parent_id,
        false, // is_folder
        workspace.master_encryption_key,
    )?;

    Ok(note_uuid)
}

/// Creates a new folder note and returns its UUID.
#[tauri::command(rename_all = "snake_case")]
pub async fn create_folder(
    state: State<'_, Mutex<AppState>>,
    title: String,
    parent_id: Option<String>,
) -> Result<String, CommandError> {
    let state = state.lock().await;
    let conn = state.database.lock().await;

    let workspace = state
        .workspace
        .clone()
        .ok_or_else(|| CommandError::unauthorized("No workspace is loaded"))?;

    let folder_uuid = db::operations::create_note(
        &conn,
        workspace.id,
        title,
        parent_id,
        true, // is_folder
        workspace.master_encryption_key,
    )?;

    Ok(folder_uuid)
}

/// Returns which lock authentication methods are configured (no secrets).
#[tauri::command(rename_all = "snake_case")]
pub async fn get_lock_settings(
    state: State<'_, Mutex<AppState>>,
    handle: AppHandle,
) -> Result<LockSettings, CommandError> {
    let state = state.lock().await;
    let conn = state.database.lock().await;
    let provider = TauriBiometricProvider { handle };

    lock::lock_settings(&conn, &provider)
}

/// Sets the fallback credential plus its required recovery credential.
#[tauri::command(rename_all = "snake_case")]
pub async fn set_lock_credential(
    state: State<'_, Mutex<AppState>>,
    handle: AppHandle,
    credential_type: String,
    credential: String,
    recovery_type: String,
    recovery: String,
    current_credential: Option<String>,
) -> Result<(), CommandError> {
    let credential_type = CredentialType::parse(&credential_type)?;
    let recovery_type = CredentialType::parse(&recovery_type)?;

    let state = state.lock().await;
    let conn = state.database.lock().await;
    let provider = TauriBiometricProvider { handle };

    lock::authorize_credential_change(
        &conn,
        &provider,
        "Change lock settings",
        current_credential.as_deref(),
    )?;
    lock::configure_fallback_with_recovery(
        &conn,
        credential_type,
        &credential,
        recovery_type,
        &recovery,
    )
}

/// Sets or rotates a recovery credential for the given scope.
#[tauri::command(rename_all = "snake_case")]
pub async fn set_recovery_credential(
    state: State<'_, Mutex<AppState>>,
    handle: AppHandle,
    scope: String,
    credential_type: String,
    credential: String,
    current_credential: Option<String>,
) -> Result<(), CommandError> {
    let scope = RecoveryScope::parse(&scope)?;
    let credential_type = CredentialType::parse(&credential_type)?;

    let state = state.lock().await;
    let conn = state.database.lock().await;
    let provider = TauriBiometricProvider { handle };

    lock::authorize_credential_change(
        &conn,
        &provider,
        "Change lock settings",
        current_credential.as_deref(),
    )?;
    lock::configure_recovery(&conn, scope, credential_type, &credential)
}

/// Deletes the fallback credential of the given type.
#[tauri::command(rename_all = "snake_case")]
pub async fn remove_lock_credential(
    state: State<'_, Mutex<AppState>>,
    handle: AppHandle,
    credential_type: String,
    current_credential: Option<String>,
) -> Result<(), CommandError> {
    let credential_type = CredentialType::parse(&credential_type)?;

    let state = state.lock().await;
    let conn = state.database.lock().await;
    let provider = TauriBiometricProvider { handle };

    lock::authorize_credential_change(
        &conn,
        &provider,
        "Remove lock credential",
        current_credential.as_deref(),
    )?;
    lock::delete_fallback(&conn, credential_type)?;

    Ok(())
}

/// Deletes both recovery credentials of the given scope.
#[tauri::command(rename_all = "snake_case")]
pub async fn remove_recovery_credential(
    state: State<'_, Mutex<AppState>>,
    handle: AppHandle,
    scope: String,
    current_credential: Option<String>,
) -> Result<(), CommandError> {
    let scope = RecoveryScope::parse(&scope)?;

    let state = state.lock().await;
    let conn = state.database.lock().await;
    let provider = TauriBiometricProvider { handle };

    lock::authorize_credential_change(
        &conn,
        &provider,
        "Remove recovery credential",
        current_credential.as_deref(),
    )?;
    lock::delete_recovery(&conn, scope)?;

    Ok(())
}

/// Fetches, decrypts, and returns a single note by UUID. Also updates the workspace's latest note.
#[tauri::command(rename_all = "snake_case")]
pub async fn get_note(
    state: State<'_, Mutex<AppState>>,
    handle: AppHandle,
    id: String,
    credential: Option<String>,
    credential_mode: Option<String>,
) -> Result<NoteResponse, CommandError> {
    let uuid = Uuid::parse_str(&id)
        .map_err(|_| CommandError::invalid_input(format!("'{}' is not a valid note ID", id)))?;

    let state = state.lock().await;
    let conn = state.database.lock().await;

    let workspace = state
        .workspace
        .clone()
        .ok_or_else(|| CommandError::unauthorized("No workspace is loaded"))?;

    let note = db::operations::get_note(&conn, uuid.to_string(), workspace.master_encryption_key)?;

    let provider = TauriBiometricProvider { handle };
    lock::authorize_note_access(
        &conn,
        &note,
        workspace.master_encryption_key,
        &provider,
        credential.as_deref(),
        credential_mode.as_deref(),
    )?;

    Workspace::update_latest_note(&conn, workspace.id, Some(&note.id))?;

    Ok(NoteResponse::from(note))
}

/// Re-encrypts and saves updated note content and metadata. Marks the note as unsynced.
#[tauri::command(rename_all = "snake_case")]
pub async fn edit_note(
    state: State<'_, Mutex<AppState>>,
    note: NoteData,
) -> Result<(), CommandError> {
    let state = state.lock().await;
    let conn = state.database.lock().await;

    let workspace = state
        .workspace
        .clone()
        .ok_or_else(|| CommandError::unauthorized("No workspace is loaded"))?;

    db::operations::update_note(&conn, note, workspace.master_encryption_key)?;

    Ok(())
}

/// Sets the locked flag for a note or folder after unlock auth.
#[tauri::command(rename_all = "snake_case")]
pub async fn set_item_lock(
    state: State<'_, Mutex<AppState>>,
    handle: AppHandle,
    id: String,
    new_locked: bool,
    credential: Option<String>,
    credential_mode: Option<String>,
) -> Result<(), CommandError> {
    let uuid = Uuid::parse_str(&id)
        .map_err(|_| CommandError::invalid_input(format!("'{}' is not a valid note ID", id)))?;

    let state = state.lock().await;
    let conn = state.database.lock().await;

    let workspace = state
        .workspace
        .clone()
        .ok_or_else(|| CommandError::unauthorized("No workspace is loaded"))?;

    let mut note =
        db::operations::get_note(&conn, uuid.to_string(), workspace.master_encryption_key)?;

    if db::operations::is_locked_by_ancestor_folder(&conn, &note, workspace.master_encryption_key)?
    {
        return Err(CommandError::invalid_input(
            "This item is locked by a parent folder",
        ));
    }

    let provider = TauriBiometricProvider { handle };
    lock::authorize_unlock(
        &conn,
        &provider,
        if new_locked {
            "Lock item"
        } else {
            "Unlock item"
        },
        if new_locked {
            "The item will not be locked if canceled"
        } else {
            "The item will not be unlocked if canceled"
        },
        credential.as_deref(),
        credential_mode.as_deref(),
    )?;

    note.locked = new_locked;

    db::operations::update_note(&conn, note, workspace.master_encryption_key)?;

    Ok(())
}

/// Returns decrypted metadata for all notes in the workspace (no content).
#[tauri::command(rename_all = "snake_case")]
pub async fn get_all_notes_metadata(
    state: State<'_, Mutex<AppState>>,
    id_workspace: u32,
) -> Result<Vec<NoteMetadata>, CommandError> {
    let state = state.lock().await;
    let conn = state.database.lock().await;

    let workspace = state
        .workspace
        .clone()
        .ok_or_else(|| CommandError::unauthorized("No workspace is loaded"))?;

    let notes = db::operations::get_notes(&conn, id_workspace)?;

    let notes_metadata = notes
        .into_iter()
        .map(|n| NoteMetadata::from_note(n, &workspace.master_encryption_key))
        .collect::<anyhow::Result<Vec<_>>>()?;

    Ok(notes_metadata)
}

/// Generates encryption keys, creates a new workspace, and sets it as active.
#[tauri::command(rename_all = "snake_case")]
pub async fn create_workspace(
    state: State<'_, Mutex<AppState>>,
    workspace_name: String,
) -> Result<(), CommandError> {
    let mut state = state.lock().await;

    let workspace = {
        let conn = state.database.lock().await;
        db::operations::create_workspace(&conn, workspace_name)?
    };

    state.workspace = Some(workspace);

    debug!("workspace created");

    Ok(())
}

/// Returns a list of all locally stored workspaces (credentials omitted).
#[tauri::command(rename_all = "snake_case")]
pub async fn get_workspaces(
    state: State<'_, Mutex<AppState>>,
) -> Result<Vec<FilteredWorkspace>, CommandError> {
    let state = state.lock().await;
    let conn = state.database.lock().await;

    let workspaces = db::operations::get_workspaces(&conn)?;

    let filtered = workspaces
        .into_iter()
        .map(FilteredWorkspace::from)
        .collect();

    Ok(filtered)
}

/// Switches the active workspace, persisting the choice to the database.
#[tauri::command(rename_all = "snake_case")]
pub async fn set_logged_workspace(
    state: State<'_, Mutex<AppState>>,
    workspace_name: String,
) -> Result<FilteredWorkspace, CommandError> {
    let mut state = state.lock().await;

    let workspace = if !workspace_name.is_empty() {
        let workspace = {
            let conn = state.database.lock().await;
            db::operations::get_workspace(&conn, workspace_name)?
                .ok_or_else(|| CommandError::not_found("Workspace doesn't exist"))?
        };

        Some(workspace)
    } else {
        None
    };

    state.workspace = workspace.clone();

    let conn = state.database.lock().await;
    db::operations::set_logged_workspace(&conn, workspace.clone())?;

    let workspace = workspace.ok_or_else(|| CommandError::not_found("Workspace not found"))?;

    Ok(FilteredWorkspace::from(workspace))
}

/// Returns the currently active workspace from in-memory state, or `None` if none is loaded.
#[tauri::command(rename_all = "snake_case")]
pub async fn get_logged_workspace(
    state: State<'_, Mutex<AppState>>,
) -> Result<Option<FilteredWorkspace>, CommandError> {
    let state = state.lock().await;

    match &state.workspace {
        Some(w) => Ok(Some(FilteredWorkspace {
            id: w.id,
            workspace_name: w.workspace_name.clone(),
        })),
        None => Ok(None),
    }
}

/// Derives account encryption material and registers the user on the server.
/// A workspace must be loaded first; login must be called separately afterwards.
#[tauri::command(rename_all = "snake_case")]
pub async fn sync_create_account(
    state: State<'_, Mutex<AppState>>,
    username: String,
    password: String,
    instance: Option<String>,
) -> Result<(), CommandError> {
    //For now, login needs to be run after create_account

    trace!("create account command received");

    let instance: String = instance.context("Instance url is empty")?;

    sync::version::ensure_server_compatible(&instance).await?;

    let state = state.lock().await;

    let workspace = state.workspace.clone().ok_or_else(|| {
        CommandError::unauthorized("A workspace must be loaded before creating an account")
    })?;

    let account = crypt::create_account(password, workspace.master_encryption_key)?;

    trace!("create account: start creating");

    sync::create_account(workspace, username, account, Some(instance)).await?;

    debug!("account has been created");

    //TODO: send back recovery key to frontend

    Ok(())
}

/// Authenticates with the server, decrypts the MEK, re-encrypts all local notes with it,
/// and persists the session token and instance URL to the workspace.
#[tauri::command(rename_all = "snake_case")]
pub async fn sync_login(
    state: State<'_, Mutex<AppState>>,
    username: String,
    password: String,
    instance: Option<String>,
) -> Result<(), CommandError> {
    trace!("login command received");

    let instance = sync::normalize_instance(&instance.context("Instance url is empty")?)?;

    sync::version::ensure_server_compatible(&instance).await?;

    let mut state = state.lock().await;

    let mut workspace = state.workspace.clone().ok_or_else(|| {
        CommandError::unauthorized("A workspace must be loaded before logging in")
    })?;

    let login_data = sync::login(username.clone(), password.clone(), instance.clone()).await?;

    debug!("account has been logged in");

    let mek = crypt::decrypt_mek(
        password,
        login_data.encrypted_mek_password,
        login_data.salt_data,
        login_data.mek_password_nonce,
    )?;

    trace!("mek decrypted");

    let notes: Vec<NoteData> = {
        let conn = state.database.lock().await;
        let notes: Vec<Note> = db::operations::get_notes(&conn, workspace.id)?;

        notes
            .into_iter()
            .map(|n| db::operations::get_note(&conn, n.uuid, workspace.master_encryption_key))
            .collect::<anyhow::Result<Vec<_>>>()?
    };

    if !notes.is_empty() {
        let conn = state.database.lock().await;
        for note in notes {
            db::operations::update_note(&conn, note, mek)?;
        }
    }

    trace!("notes converted using server key");

    workspace.master_encryption_key = mek;
    workspace.token = Some(login_data.token);
    workspace.instance = Some(instance);
    workspace.username = Some(username);

    {
        let conn = state.database.lock().await;
        db::operations::update_workspace(&conn, workspace.clone())?;
    }

    trace!("db workspace modified");

    state.workspace = Some(workspace);

    trace!("state modified: {state:?}");

    Ok(())
}

/// Clears the active workspace's server credentials in memory and in the database.
pub async fn clear_session(state: &Mutex<AppState>) -> Result<(), CommandError> {
    let mut state = state.lock().await;

    let workspace = state
        .workspace
        .clone()
        .ok_or_else(|| CommandError::unauthorized("No workspace is loaded"))?;

    {
        let conn = state.database.lock().await;
        db::operations::sync_logout_workspace(&conn, workspace.workspace_name.clone())?;
    }

    state.workspace = {
        let conn = state.database.lock().await;
        db::operations::get_workspace(&conn, workspace.workspace_name)?
    };

    Ok(())
}

/// Clears server credentials (token, instance, username) from the workspace without deleting notes.
#[tauri::command(rename_all = "snake_case")]
pub async fn sync_logout(state: State<'_, Mutex<AppState>>) -> Result<(), CommandError> {
    let workspace = state
        .lock()
        .await
        .workspace
        .clone()
        .ok_or_else(|| CommandError::unauthorized("No workspace is loaded"))?;

    sync::revoke_session(&workspace);
    clear_session(&state).await
}

/// Fully removes the active workspace and all its notes from local storage.
#[tauri::command(rename_all = "snake_case")]
pub async fn logout(state: State<'_, Mutex<AppState>>) -> Result<(), CommandError> {
    let mut state = state.lock().await;

    let workspace = state
        .workspace
        .clone()
        .ok_or_else(|| CommandError::unauthorized("No workspace is loaded"))?;

    sync::revoke_session(&workspace);

    {
        let conn = state.database.lock().await;
        db::operations::logout_workspace(&conn, workspace.workspace_name)?;
    }

    state.workspace = None;

    Ok(())
}

/// Returns the application version string from `Cargo.toml`.
#[tauri::command(rename_all = "snake_case")]
pub async fn get_version(_state: State<'_, Mutex<AppState>>) -> Result<&'static str, CommandError> {
    Ok(env!("CARGO_PKG_VERSION"))
}

/// Soft-deletes a note by setting its `deleted` flag (it remains locally until synced).
#[tauri::command(rename_all = "snake_case")]
pub async fn delete_note(
    state: State<'_, Mutex<AppState>>,
    id: String,
) -> Result<(), CommandError> {
    let state = state.lock().await;
    let conn = state.database.lock().await;

    let workspace = state
        .workspace
        .clone()
        .ok_or_else(|| CommandError::unauthorized("No workspace is loaded"))?;

    let mut note = db::operations::get_note(&conn, id, workspace.master_encryption_key)?;

    note.deleted = true;

    db::operations::update_note(&conn, note, workspace.master_encryption_key)?;

    Workspace::update_latest_note(&conn, workspace.id, None)?;

    Ok(())
}

/// Restores a soft-deleted note by clearing its `deleted` flag.
#[tauri::command(rename_all = "snake_case")]
pub async fn restore_note(
    state: State<'_, Mutex<AppState>>,
    id: String,
) -> Result<(), CommandError> {
    let state = state.lock().await;
    let conn = state.database.lock().await;

    let workspace = state
        .workspace
        .clone()
        .ok_or_else(|| CommandError::unauthorized("No workspace is loaded"))?;

    let mut note = db::operations::get_note(&conn, id, workspace.master_encryption_key)?;

    note.deleted = false;

    db::operations::update_note(&conn, note, workspace.master_encryption_key)?;

    Ok(())
}

/// Returns the UUID of the last note the user had open, used to restore state on startup.
#[tauri::command(rename_all = "snake_case")]
pub async fn get_latest_note_id(
    state: State<'_, Mutex<AppState>>,
) -> Result<Option<String>, CommandError> {
    let state = state.lock().await;

    let workspace = state
        .workspace
        .clone()
        .ok_or_else(|| CommandError::unauthorized("No workspace is loaded"))?;

    Ok(workspace.latest_note_id)
}

/// Resolves a sync conflict for a note.
/// `local=true` force-pushes the local version to the server;
/// `local=false` fetches the server version and overwrites the local copy.
#[tauri::command(rename_all = "snake_case")]
pub async fn handle_conflict(
    state: State<'_, Mutex<AppState>>,
    handle: AppHandle,
    id: String,
    local: bool,
) -> Result<(), CommandError> {
    //Handle the conflict with note.
    //  Either keep the note local (local=1) or replace with the server one (local=0)
    //TODO: should this be inside `sync`?

    let state = state.lock().await;
    let workspace = state
        .workspace
        .clone()
        .ok_or_else(|| CommandError::unauthorized("No workspace is loaded"))?;

    match local {
        true => {
            let mut note = {
                let conn = state.database.lock().await;
                let mut note = Note::select(&conn, id)
                    .context("Failed to find note")?
                    .ok_or_else(|| CommandError::not_found("Note not found"))?;

                note.synched = true;
                note.update(&conn)
                    .context("Failed to mark note as synched")?;

                note
            };

            note.updated_at = Local::now().to_utc().timestamp();

            let username = workspace
                .username
                .clone()
                .ok_or_else(|| anyhow::anyhow!("Workspace has no username"))?;
            let token = workspace
                .token
                .clone()
                .ok_or_else(|| anyhow::anyhow!("Workspace has no token"))?;
            let instance = workspace
                .instance
                .clone()
                .ok_or_else(|| anyhow::anyhow!("Workspace has no instance"))?;

            let sent_notes = SentNotes {
                username,
                notes: vec![note.into()],
                token,
                force: true,
            };

            let results = sync::operations::send_notes(sent_notes, instance).await?;

            for result in results {
                match result.status {
                    shared::NoteStatus::Ok(_) => {}
                    shared::NoteStatus::Conflict(conflicted_note) => {
                        error!(
                            "Conflict in conflict handling, this shouldn't happen: {:?}",
                            conflicted_note
                        );
                    }
                }
            }

            debug!("conflicted note has been sent to server");
        }
        false => {
            let username = workspace
                .username
                .clone()
                .ok_or_else(|| anyhow::anyhow!("Workspace has no username"))?;
            let token = workspace
                .token
                .clone()
                .ok_or_else(|| anyhow::anyhow!("Workspace has no token"))?;
            let instance = workspace
                .instance
                .clone()
                .ok_or_else(|| anyhow::anyhow!("Workspace has no instance"))?;

            let params = SelectNoteParams {
                username,
                note_id: id,
            };

            let note = sync::operations::select_note(params, &token, instance).await?;

            {
                let conn = state.database.lock().await;

                let note = db::schema::Note::from(note);
                note.update(&conn)
                    .context("Failed to save server note locally")?;

                let all_notes = db::operations::get_notes(&conn, workspace.id)?;

                let notes_metadata = all_notes
                    .into_iter()
                    .map(|n| NoteMetadata::from_note(n, &workspace.master_encryption_key))
                    .collect::<anyhow::Result<Vec<_>>>()?;

                handle
                    .emit("new_note_metadata", &notes_metadata)
                    .context("Failed to emit updated notes")?;
            }

            debug!("conflicted note has been saved locally");
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use aes_gcm::{Aes256Gcm, aead::Generate};

    fn random_key() -> aes_gcm::Key<Aes256Gcm> {
        aes_gcm::Key::<Aes256Gcm>::generate()
    }

    fn dummy_workspace(name: &str) -> Workspace {
        Workspace {
            id: 7,
            workspace_name: name.to_string(),
            username: Some("alice".to_string()),
            master_encryption_key: random_key(),
            salt_recovery_data: "salt".to_string(),
            mek_recovery_nonce: vec![],
            encrypted_mek_recovery: vec![],
            token: None,
            instance: None,
            last_sync_at: 0,
            latest_note_id: None,
        }
    }

    // --- CommandError constructors ---

    #[test]
    fn command_error_unauthorized_has_correct_kind() {
        let e = CommandError::unauthorized("not logged in");
        assert!(matches!(e.kind, ErrorKind::Unauthorized));
        assert_eq!(e.message, "not logged in");
    }

    #[test]
    fn command_error_not_found_has_correct_kind() {
        let e = CommandError::not_found("note missing");
        assert!(matches!(e.kind, ErrorKind::NotFound));
        assert_eq!(e.message, "note missing");
    }

    #[test]
    fn command_error_invalid_input_has_correct_kind() {
        let e = CommandError::invalid_input("empty name");
        assert!(matches!(e.kind, ErrorKind::InvalidInput));
        assert_eq!(e.message, "empty name");
    }

    #[test]
    fn command_error_lock_required_carries_challenge() {
        let challenge = LockChallenge {
            reason: "Open locked item".to_string(),
            primary: "fallback".to_string(),
            credential_type: "pin".to_string(),
            biometric_available: false,
            biometric_error: Some("no hardware".to_string()),
            fallback_available: true,
            fallback_credential_type: "pin".to_string(),
            recovery_available: false,
            recovery_credential_type: "none".to_string(),
            setup_required: false,
        };
        let e = CommandError::lock_required("Authentication required", challenge);
        assert!(matches!(e.kind, ErrorKind::LockRequired));
        assert!(e.lock.is_some());
        let json = serde_json::to_string(&e).unwrap();
        assert!(json.contains("\"kind\":\"lock_required\""));
        assert!(json.contains("\"primary\":\"fallback\""));
    }

    #[test]
    fn command_error_without_lock_omits_lock_field() {
        let e = CommandError::unauthorized("nope");
        let json = serde_json::to_string(&e).unwrap();
        assert!(!json.contains("\"lock\""));
    }

    // --- From<anyhow::Error> ---

    #[test]
    fn command_error_from_plain_anyhow_is_internal() {
        let e: CommandError = anyhow::anyhow!("db error").into();
        assert!(matches!(e.kind, ErrorKind::Internal));
    }

    #[test]
    fn command_error_from_reqwest_error_is_network() {
        // Build a reqwest::Error by triggering a URL parse failure wrapped in anyhow.
        let reqwest_err = reqwest::blocking::get("not-a-valid-url://bad").unwrap_err();
        let anyhow_err = anyhow::Error::new(reqwest_err);
        let e: CommandError = anyhow_err.into();
        assert!(matches!(e.kind, ErrorKind::Network));
    }

    // --- FilteredWorkspace ---

    #[test]
    fn filtered_workspace_from_workspace() {
        let ws = dummy_workspace("my_ws");
        let filtered = FilteredWorkspace::from(ws);
        assert_eq!(filtered.id, 7);
        assert_eq!(filtered.workspace_name, "my_ws");
    }
}
