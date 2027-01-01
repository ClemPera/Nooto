import { LockChallenge, LockSettings } from "../lib/lock";

export function makeChallenge(overrides: Partial<LockChallenge> = {}): LockChallenge {
  return {
    reason: "Open locked item",
    primary: "fallback",
    credential_type: "pin",
    biometric_available: false,
    biometric_error: null,
    fallback_available: true,
    fallback_credential_type: "pin",
    recovery_available: false,
    recovery_credential_type: "none",
    setup_required: false,
    ...overrides,
  };
}

export function makeSettings(overrides: Partial<LockSettings> = {}): LockSettings {
  return {
    biometric_available: true,
    biometric_error: null,
    has_fallback_pin: false,
    has_fallback_password: false,
    has_recovery: false,
    recovery_type: null,
    has_biometric_recovery: false,
    biometric_recovery_type: null,
    ...overrides,
  };
}

export function lockRequired(challenge: LockChallenge) {
  return { kind: "lock_required", message: "Lock required", lock: challenge };
}

export function unauthorized(message = "Incorrect PIN or password") {
  return { kind: "unauthorized", message };
}
