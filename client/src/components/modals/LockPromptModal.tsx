import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useModals } from "../../store/modals";
import type { CredentialKind, LockChallenge, LockCredentialMode } from "../../lib/lock";
import Icon from "../icons/Icon";

type PromptMode = "primary" | "fallback" | "recovery";

const INPUT_CLASS =
  "w-full px-3 py-2 bg-slate-700 border border-slate-600 rounded-lg text-sm text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:opacity-60";

function pickKind(challenge: LockChallenge, mode: PromptMode): CredentialKind {
  if (mode === "fallback") return challenge.fallback_credential_type;
  if (mode === "recovery") return challenge.recovery_credential_type;
  return challenge.credential_type;
}

function pickCredentialMode(
  challenge: LockChallenge,
  mode: PromptMode,
): LockCredentialMode | undefined {
  if (mode === "fallback") return "fallback";
  if (mode === "recovery") return "recovery";
  if (challenge.primary === "fallback") return "fallback";
  if (challenge.primary === "recovery") return "recovery";
  return undefined;
}

function labelForKind(kind: CredentialKind, mode: PromptMode): string {
  if (kind === "pin") return "PIN";
  if (kind === "password") return "Password";
  if (kind === "either") return "PIN or password";
  return mode === "recovery" ? "Recovery credential" : "Credential";
}

export default function LockPromptModal() {
  const lockPrompt = useModals((state) => state.lockPrompt);
  const [mode, setMode] = useState<PromptMode>("primary");
  const [value, setValue] = useState("");
  const [localError, setLocalError] = useState("");
  const [dismissedError, setDismissedError] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const lastChallengeRef = useRef<LockChallenge | null>(null);

  useEffect(() => {
    if (!lockPrompt) {
      lastChallengeRef.current = null;
      return;
    }
    setValue("");
    setLocalError("");
    setDismissedError(false);
    setSubmitting(false);
    if (lastChallengeRef.current !== lockPrompt.challenge) {
      lastChallengeRef.current = lockPrompt.challenge;
      setMode("primary");
    }
  }, [lockPrompt]);

  useEffect(() => {
    if (!lockPrompt) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") lockPrompt?.cancel();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lockPrompt]);

  if (!lockPrompt) return null;

  const { challenge } = lockPrompt;
  const promptError = lockPrompt.error && !dismissedError ? lockPrompt.error : "";

  if (challenge.setup_required) {
    return (
      <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
        <div
          className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
          onClick={() => lockPrompt.cancel()}
        />
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="lock-prompt-title"
          className="relative w-full max-w-md rounded-2xl border border-slate-700 bg-slate-800 p-6 shadow-2xl"
        >
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-blue-500/10">
            <Icon name="lock" className="h-6 w-6 text-blue-400" />
          </div>
          <h2 id="lock-prompt-title" className="text-lg font-bold text-white">
            Unlock setup needed
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-300">
            No unlock method is configured and biometrics are not available on this device. Set
            up a PIN or password in Settings to unlock locked items.
          </p>
          <div className="mt-5 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => lockPrompt.openSettings()}
              className="w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700"
            >
              Open Settings
            </button>
            <button
              type="button"
              onClick={() => lockPrompt.cancel()}
              className="w-full rounded-lg bg-slate-700 px-4 py-2.5 text-sm font-medium text-slate-200 transition-colors hover:bg-slate-600"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    );
  }

  const kind = pickKind(challenge, mode);
  const label = labelForKind(kind, mode);
  const isPin = kind === "pin";
  const isRecovery = mode === "recovery" || (mode === "primary" && challenge.primary === "recovery");
  const isFallback = mode === "fallback" || (mode === "primary" && challenge.primary === "fallback");
  const canUseRecovery = !isRecovery && challenge.recovery_available;
  const canUseFallback = !isFallback && challenge.fallback_available;

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitting) return;
    if (!value) {
      setLocalError(
        kind === "pin"
          ? "Enter your PIN"
          : kind === "either"
            ? "Enter your PIN or password"
            : "Enter your password",
      );
      return;
    }
    setLocalError("");
    setSubmitting(true);
    lockPrompt!.submit({
      credential: value,
      credential_mode: pickCredentialMode(challenge, mode),
    });
  }

  function switchMode(next: PromptMode) {
    setMode(next);
    setValue("");
    setLocalError("");
    setDismissedError(true);
  }

  const displayedError = promptError || localError;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
        onClick={() => lockPrompt.cancel()}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="lock-prompt-title"
        className="relative w-full max-w-md rounded-2xl border border-slate-700 bg-slate-800 p-6 shadow-2xl"
      >
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-blue-500/10">
          <Icon name="lock" className="h-6 w-6 text-blue-400" />
        </div>
        <h2 id="lock-prompt-title" className="text-lg font-bold text-white">
          Authentication required
        </h2>
        <p className="mt-1 text-sm text-slate-400">{challenge.reason}</p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div>
            <label
              htmlFor="lock-prompt-input"
              className="mb-1 block text-xs font-medium text-slate-300"
            >
              {label}
            </label>
            <input
              id="lock-prompt-input"
              type="password"
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                setLocalError("");
                setDismissedError(true);
              }}
              inputMode={isPin ? "numeric" : undefined}
              pattern={isPin ? "[0-9]*" : undefined}
              autoComplete="off"
              autoFocus
              disabled={submitting}
              className={INPUT_CLASS}
              placeholder={
                kind === "pin" ? "Enter PIN" : kind === "either" ? "Enter PIN or password" : "Enter password"
              }
            />
          </div>

          {displayedError && (
            <p role="alert" className="text-xs text-red-400">
              {displayedError}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
          >
            {submitting ? "Checking..." : "Continue"}
          </button>
          <button
            type="button"
            onClick={() => lockPrompt.cancel()}
            disabled={submitting}
            className="w-full rounded-lg bg-slate-700 px-4 py-2.5 text-sm font-medium text-slate-200 transition-colors hover:bg-slate-600"
          >
            Cancel
          </button>
        </form>

        {(canUseRecovery || canUseFallback) && (
          <div className="mt-4 flex justify-center gap-4 border-t border-slate-700 pt-3">
            {canUseRecovery && (
              <button
                type="button"
                onClick={() => switchMode("recovery")}
                className="text-xs font-medium text-blue-400 transition-colors hover:text-blue-300"
              >
                Use recovery
              </button>
            )}
            {canUseFallback && (
              <button
                type="button"
                onClick={() => switchMode("fallback")}
                className="text-xs font-medium text-blue-400 transition-colors hover:text-blue-300"
              >
                Use fallback
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
