import { CredentialType } from "./lock";

export type FallbackFormValues = {
  credentialType: CredentialType;
  credential: string;
  confirm: string;
  recoveryType: CredentialType;
  recovery: string;
  recoveryConfirm: string;
};

export type FallbackFormErrors = {
  credential?: string;
  confirm?: string;
  recovery?: string;
  recoveryConfirm?: string;
};

export type RecoveryFormErrors = {
  credential?: string;
  confirm?: string;
};

function typeLabel(type: CredentialType): string {
  return type === "pin" ? "PIN" : "password";
}

/** Returns a validation message for a single credential value, or null when valid. */
export function validateCredentialValue(type: CredentialType, value: string): string | null {
  if (!value) return `Enter a ${typeLabel(type)}`;
  if (type === "pin") {
    if (!/^\d+$/.test(value)) return "PIN must contain only digits";
    if (value.length < 4) return "PIN must be at least 4 digits";
  } else if (value.length < 4) {
    return "Password must be at least 4 characters";
  }
  return null;
}

/** Validates a fallback credential form, including the paired recovery credential. */
export function validateFallbackForm(values: FallbackFormValues): FallbackFormErrors {
  const errors: FallbackFormErrors = {};

  const credentialError = validateCredentialValue(values.credentialType, values.credential);
  if (credentialError) errors.credential = credentialError;

  if (!values.confirm) {
    errors.confirm = `Confirm the ${typeLabel(values.credentialType)}`;
  } else if (values.credential && values.confirm !== values.credential) {
    errors.confirm = values.credentialType === "pin" ? "PINs do not match" : "Passwords do not match";
  }

  if (!values.recovery) {
    errors.recovery = "Recovery credential is required";
  } else {
    const recoveryError = validateCredentialValue(values.recoveryType, values.recovery);
    if (recoveryError) errors.recovery = recoveryError;
  }

  if (!values.recoveryConfirm) {
    errors.recoveryConfirm = "Confirm the recovery credential";
  } else if (values.recovery && values.recoveryConfirm !== values.recovery) {
    errors.recoveryConfirm = "Recovery credentials do not match";
  }

  if (values.credential && values.recovery && values.credential === values.recovery) {
    errors.recovery = "Recovery credential must be different from the fallback credential";
  }

  return errors;
}

/** Validates a standalone recovery credential form (biometric scope). */
export function validateRecoveryForm(
  type: CredentialType,
  credential: string,
  confirm: string,
): RecoveryFormErrors {
  const errors: RecoveryFormErrors = {};

  if (!credential) {
    errors.credential = "Recovery credential is required";
  } else {
    const credentialError = validateCredentialValue(type, credential);
    if (credentialError) {
      errors.credential = credentialError.replace(/^Enter a /, "Enter a recovery ");
    }
  }

  if (!confirm) {
    errors.confirm = "Confirm the recovery credential";
  } else if (credential && confirm !== credential) {
    errors.confirm = "Recovery credentials do not match";
  }

  return errors;
}
