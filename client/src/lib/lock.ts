export type CredentialType = "pin" | "password";
export type CredentialKind = CredentialType | "either" | "none";
export type LockCredentialMode = "fallback" | "recovery";

/** Describes how the backend wants the user to prove they may perform a locked action. */
export type LockChallenge = {
  reason: string;
  primary: "biometric" | "fallback" | "recovery" | "none";
  credential_type: CredentialKind;
  biometric_available: boolean;
  biometric_error: string | null;
  fallback_available: boolean;
  fallback_credential_type: CredentialKind;
  recovery_available: boolean;
  recovery_credential_type: CredentialKind;
  /** True only when biometrics are unavailable and no credential is configured. */
  setup_required: boolean;
};

export type LockSettings = {
  biometric_available: boolean;
  biometric_error: string | null;
  has_fallback_pin: boolean;
  has_fallback_password: boolean;
  has_recovery: boolean;
  recovery_type: CredentialType | null;
  has_biometric_recovery: boolean;
  biometric_recovery_type: CredentialType | null;
};

export type LockAuthAnswer = {
  credential: string;
  credential_mode?: LockCredentialMode;
};
