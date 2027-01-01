import { invoke } from "@tauri-apps/api/core";
import { useModals } from "../store/modals";
import { isCommandError, isLockRequiredError } from "./errors";
import type { LockAuthAnswer, LockChallenge, LockSettings } from "./lock";
import type { NoteContent } from "../types";

export type LockAwareResult<T> =
  | { status: "ok"; value: T }
  | { status: "cancelled" }
  | { status: "error"; error: unknown };

type PromptAnswer = LockAuthAnswer | "cancelled" | "settings";

/** Opens the lock prompt and retries `attempt` until it succeeds, is cancelled, or fails. */
async function authenticate<T>(
  challenge: LockChallenge,
  attempt: (answer: LockAuthAnswer) => Promise<T>,
): Promise<LockAwareResult<T>> {
  let current = challenge;
  let error: string | null = null;

  while (true) {
    const answer = await new Promise<PromptAnswer>((resolve) => {
      useModals.getState().setLockPrompt({
        challenge: current,
        error,
        submit: resolve,
        cancel: () => resolve("cancelled"),
        openSettings: () => resolve("settings"),
      });
    });

    if (answer === "cancelled" || answer === "settings") {
      useModals.getState().setLockPrompt(null);
      if (answer === "settings") useModals.getState().setShowSettings(true);
      return { status: "cancelled" };
    }

    try {
      const value = await attempt(answer);
      useModals.getState().setLockPrompt(null);
      return { status: "ok", value };
    } catch (e) {
      if (isLockRequiredError(e)) {
        current = e.lock;
        error = null;
        continue;
      }
      if (isCommandError(e) && e.kind === "unauthorized") {
        error = e.message;
        continue;
      }
      useModals.getState().setLockPrompt(null);
      return { status: "error", error: e };
    }
  }
}

/** Runs a command that accepts credential/credential_mode, prompting on lock_required. */
export async function runLockAware<T>(
  run: (auth: LockAuthAnswer | null) => Promise<T>,
): Promise<LockAwareResult<T>> {
  try {
    return { status: "ok", value: await run(null) };
  } catch (error) {
    if (!isLockRequiredError(error)) return { status: "error", error };
    return authenticate(error.lock, (answer) => run(answer));
  }
}

/** Runs a settings command that accepts an optional `current_credential`. */
export function runWithCurrentCredential<T>(
  call: (currentCredential: string | null) => Promise<T>,
): Promise<LockAwareResult<T>> {
  return runLockAware((auth) => call(auth ? auth.credential : null));
}

/** Fetches a note, prompting for credentials when the note or a parent folder is locked. */
export function getNoteLockAware(id: string): Promise<LockAwareResult<NoteContent>> {
  return runLockAware(
    (auth) => invoke("get_note", { id, ...(auth ?? {}) }) as Promise<NoteContent>,
  );
}

/** Locks or unlocks an item, prompting for credentials when the backend requires them. */
export function setItemLock(id: string, newLocked: boolean): Promise<LockAwareResult<void>> {
  return runLockAware(
    (auth) =>
      invoke("set_item_lock", {
        id,
        new_locked: newLocked,
        ...(auth ?? {}),
      }) as Promise<void>,
  );
}

/** Loads the current lock configuration. Not lock-aware: the backend never restricts it. */
export async function getLockSettings(): Promise<LockSettings> {
  return (await invoke("get_lock_settings")) as LockSettings;
}

export type SettingsCredentialArgs = {
  credential_type: "pin" | "password";
  credential: string;
  recovery_type: "pin" | "password";
  recovery: string;
};

export function setLockCredential(args: SettingsCredentialArgs): Promise<LockAwareResult<void>> {
  return runWithCurrentCredential(
    (current) =>
      invoke("set_lock_credential", {
        ...args,
        ...(current !== null ? { current_credential: current } : {}),
      }) as Promise<void>,
  );
}

export function setRecoveryCredential(args: {
  scope: "fallback" | "biometric";
  credential_type: "pin" | "password";
  credential: string;
}): Promise<LockAwareResult<void>> {
  return runWithCurrentCredential(
    (current) =>
      invoke("set_recovery_credential", {
        ...args,
        ...(current !== null ? { current_credential: current } : {}),
      }) as Promise<void>,
  );
}

export function removeLockCredential(args: {
  credential_type: "pin" | "password";
}): Promise<LockAwareResult<void>> {
  return runWithCurrentCredential(
    (current) =>
      invoke("remove_lock_credential", {
        ...args,
        ...(current !== null ? { current_credential: current } : {}),
      }) as Promise<void>,
  );
}

export function removeRecoveryCredential(args: {
  scope: "fallback" | "biometric";
}): Promise<LockAwareResult<void>> {
  return runWithCurrentCredential(
    (current) =>
      invoke("remove_recovery_credential", {
        ...args,
        ...(current !== null ? { current_credential: current } : {}),
      }) as Promise<void>,
  );
}
