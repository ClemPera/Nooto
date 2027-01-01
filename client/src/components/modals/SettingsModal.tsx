import { useCallback, useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { useGeneral, syncStatusEnum } from "../../store/general";
import { useModals } from "../../store/modals";
import { useToasts } from "../../store/toasts";
import { extractMessage, handleCommandError } from "../../lib/errors";
import type { LockAwareResult } from "../../lib/lockAuth";
import {
  getLockSettings,
  removeLockCredential,
  removeRecoveryCredential,
  setLockCredential,
  setRecoveryCredential,
} from "../../lib/lockAuth";
import type { CredentialType, LockSettings } from "../../lib/lock";
import type { FallbackFormErrors, RecoveryFormErrors } from "../../lib/lockCredentials";
import { validateFallbackForm, validateRecoveryForm } from "../../lib/lockCredentials";
import Icon from "../icons/Icon";

const INPUT_CLASS =
  "w-full px-3 py-2 bg-slate-700 border border-slate-600 rounded-lg text-sm text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:opacity-60";

type RemoveTarget = "fallback-pin" | "fallback-password" | "biometric-recovery";

type SettingsView =
  | { kind: "fallback"; credentialType: CredentialType }
  | { kind: "biometric-recovery" }
  | { kind: "confirm-remove"; target: RemoveTarget };

type FallbackInput = {
  credentialType: CredentialType;
  credential: string;
  recoveryType: CredentialType;
  recovery: string;
};

function credentialLabel(type: CredentialType): string {
  return type === "pin" ? "PIN" : "password";
}

function inputProps(type: CredentialType) {
  return type === "pin"
    ? { type: "password" as const, inputMode: "numeric" as const, pattern: "[0-9]*", autoComplete: "off" }
    : { type: "password" as const, autoComplete: "new-password" };
}

function NoRecoveryWarning({ synced }: { synced: boolean }) {
  return (
    <div className="flex gap-2.5 rounded-xl border border-amber-500/20 bg-amber-500/10 p-3">
      <Icon name="warning" className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
      <p className="text-xs leading-relaxed text-amber-200">
        {synced
          ? "If you lose both your primary unlock method and your recovery credential, locked items cannot be unlocked. You would need to clear local account data and log in again to resync."
          : "If you lose both your primary unlock method and your recovery credential, locked items cannot be unlocked. This workspace only exists on this device, so everything in it will be lost."}
      </p>
    </div>
  );
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="mt-1 text-xs text-red-400">
      {message}
    </p>
  );
}

function CredentialTypeToggle({
  value,
  onChange,
  label,
}: {
  value: CredentialType;
  onChange: (type: CredentialType) => void;
  label: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex rounded-lg border border-slate-600 bg-slate-700/50 p-0.5"
    >
      {(["pin", "password"] as const).map((type) => (
        <button
          key={type}
          type="button"
          aria-pressed={value === type}
          onClick={() => onChange(type)}
          className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
            value === type ? "bg-blue-600 text-white" : "text-slate-300 hover:text-white"
          }`}
        >
          {type === "pin" ? "PIN" : "Password"}
        </button>
      ))}
    </div>
  );
}

function ActionButton({
  onClick,
  danger,
  children,
}: {
  onClick: () => void;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
        danger
          ? "border-red-400/20 bg-red-400/10 text-red-400 hover:bg-red-400/20"
          : "border-slate-600 bg-slate-700 text-slate-200 hover:bg-slate-600"
      }`}
    >
      {children}
    </button>
  );
}

function FallbackForm({
  credentialType,
  hasExisting,
  synced,
  onSubmit,
  onCancel,
}: {
  credentialType: CredentialType;
  hasExisting: boolean;
  synced: boolean;
  onSubmit: (values: FallbackInput) => Promise<boolean>;
  onCancel: () => void;
}) {
  const label = credentialLabel(credentialType);
  const [credential, setCredential] = useState("");
  const [confirm, setConfirm] = useState("");
  const [recoveryType, setRecoveryType] = useState<CredentialType>(
    credentialType === "pin" ? "password" : "pin",
  );
  const [recovery, setRecovery] = useState("");
  const [recoveryConfirm, setRecoveryConfirm] = useState("");
  const [errors, setErrors] = useState<FallbackFormErrors>({});
  const [submitting, setSubmitting] = useState(false);

  const recoveryLabel = credentialLabel(recoveryType);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitting) return;
    const nextErrors = validateFallbackForm({
      credentialType,
      credential,
      confirm,
      recoveryType,
      recovery,
      recoveryConfirm,
    });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    setSubmitting(true);
    const ok = await onSubmit({ credentialType, credential, recoveryType, recovery });
    if (!ok) setSubmitting(false);
  }

  return (
    <div>
      <h3 className="text-base font-semibold text-white">
        {hasExisting ? "Change" : "Set"} fallback {label}
      </h3>
      <p className="mt-1 text-xs text-slate-400">
        Used when biometrics are not available. You also need a recovery credential in case you
        forget this {label}.
      </p>
      <div className="mt-3">
        <NoRecoveryWarning synced={synced} />
      </div>

      <form onSubmit={handleSubmit} noValidate className="mt-4 space-y-3">
        <div>
          <label
            htmlFor="fallback-primary"
            className="mb-1 block text-xs font-medium text-slate-300"
          >
            Fallback {label}
          </label>
          <input
            id="fallback-primary"
            {...inputProps(credentialType)}
            value={credential}
            onChange={(event) => {
              setCredential(event.target.value);
              setErrors((prev) => ({ ...prev, credential: undefined }));
            }}
            disabled={submitting}
            className={INPUT_CLASS}
          />
          <FieldError message={errors.credential} />
        </div>

        <div>
          <label
            htmlFor="fallback-confirm"
            className="mb-1 block text-xs font-medium text-slate-300"
          >
            Confirm fallback {label}
          </label>
          <input
            id="fallback-confirm"
            {...inputProps(credentialType)}
            value={confirm}
            onChange={(event) => {
              setConfirm(event.target.value);
              setErrors((prev) => ({ ...prev, confirm: undefined }));
            }}
            disabled={submitting}
            className={INPUT_CLASS}
          />
          <FieldError message={errors.confirm} />
        </div>

        <div className="border-t border-slate-700 pt-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-300">Recovery type</span>
            <CredentialTypeToggle
              value={recoveryType}
              label="Recovery credential type"
              onChange={(type) => {
                setRecoveryType(type);
                setRecovery("");
                setRecoveryConfirm("");
                setErrors((prev) => ({
                  ...prev,
                  recovery: undefined,
                  recoveryConfirm: undefined,
                }));
              }}
            />
          </div>

          <label
            htmlFor="fallback-recovery"
            className="mb-1 block text-xs font-medium text-slate-300"
          >
            Recovery {recoveryLabel}
          </label>
          <input
            id="fallback-recovery"
            {...inputProps(recoveryType)}
            value={recovery}
            onChange={(event) => {
              setRecovery(event.target.value);
              setErrors((prev) => ({ ...prev, recovery: undefined }));
            }}
            disabled={submitting}
            className={INPUT_CLASS}
          />
          <FieldError message={errors.recovery} />

          <div className="mt-3">
            <label
              htmlFor="fallback-recovery-confirm"
              className="mb-1 block text-xs font-medium text-slate-300"
            >
              Confirm recovery {recoveryLabel}
            </label>
            <input
              id="fallback-recovery-confirm"
              {...inputProps(recoveryType)}
              value={recoveryConfirm}
              onChange={(event) => {
                setRecoveryConfirm(event.target.value);
                setErrors((prev) => ({ ...prev, recoveryConfirm: undefined }));
              }}
              disabled={submitting}
              className={INPUT_CLASS}
            />
            <FieldError message={errors.recoveryConfirm} />
          </div>
        </div>

        <div className="flex gap-2 pt-1">
          <button
            type="submit"
            disabled={submitting}
            className="flex-1 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
          >
            {submitting ? "Saving..." : `Save fallback ${label}`}
          </button>
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium text-slate-200 transition-colors hover:bg-slate-600"
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}

function BiometricRecoveryForm({
  hasExisting,
  synced,
  onSubmit,
  onCancel,
}: {
  hasExisting: boolean;
  synced: boolean;
  onSubmit: (type: CredentialType, credential: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [type, setType] = useState<CredentialType>("password");
  const [credential, setCredential] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<RecoveryFormErrors>({});
  const [submitting, setSubmitting] = useState(false);

  const label = credentialLabel(type);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitting) return;
    const nextErrors = validateRecoveryForm(type, credential, confirm);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    setSubmitting(true);
    const ok = await onSubmit(type, credential);
    if (!ok) setSubmitting(false);
  }

  return (
    <div>
      <h3 className="text-base font-semibold text-white">
        {hasExisting ? "Change" : "Set"} biometric recovery credential
      </h3>
      <p className="mt-1 text-xs text-slate-400">
        Used to unlock items with your recovery credential when biometrics are not available.
      </p>
      <div className="mt-3">
        <NoRecoveryWarning synced={synced} />
      </div>

      <form onSubmit={handleSubmit} noValidate className="mt-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-300">Recovery credential type</span>
          <CredentialTypeToggle
            value={type}
            label="Recovery credential type"
            onChange={(next) => {
              setType(next);
              setCredential("");
              setConfirm("");
              setErrors({});
            }}
          />
        </div>

        <div>
          <label
            htmlFor="biometric-recovery"
            className="mb-1 block text-xs font-medium text-slate-300"
          >
            Recovery {label}
          </label>
          <input
            id="biometric-recovery"
            {...inputProps(type)}
            value={credential}
            onChange={(event) => {
              setCredential(event.target.value);
              setErrors((prev) => ({ ...prev, credential: undefined }));
            }}
            disabled={submitting}
            className={INPUT_CLASS}
          />
          <FieldError message={errors.credential} />
        </div>

        <div>
          <label
            htmlFor="biometric-recovery-confirm"
            className="mb-1 block text-xs font-medium text-slate-300"
          >
            Confirm recovery {label}
          </label>
          <input
            id="biometric-recovery-confirm"
            {...inputProps(type)}
            value={confirm}
            onChange={(event) => {
              setConfirm(event.target.value);
              setErrors((prev) => ({ ...prev, confirm: undefined }));
            }}
            disabled={submitting}
            className={INPUT_CLASS}
          />
          <FieldError message={errors.confirm} />
        </div>

        <div className="flex gap-2 pt-1">
          <button
            type="submit"
            disabled={submitting}
            className="flex-1 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
          >
            {submitting ? "Saving..." : "Save recovery credential"}
          </button>
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium text-slate-200 transition-colors hover:bg-slate-600"
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}

function ConfirmRemove({
  title,
  message,
  confirmLabel,
  synced,
  busy,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  synced: boolean;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div>
      <h3 className="text-base font-semibold text-white">{title}</h3>
      <p className="mt-2 text-sm text-slate-300">{message}</p>
      <div className="mt-4">
        <NoRecoveryWarning synced={synced} />
      </div>
      <div className="mt-5 flex gap-2">
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy}
          className="flex-1 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-700 disabled:opacity-50"
        >
          {busy ? "Removing..." : confirmLabel}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium text-slate-200 transition-colors hover:bg-slate-600"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function removeCopy(target: RemoveTarget): { title: string; message: string; confirmLabel: string } {
  if (target === "biometric-recovery") {
    return {
      title: "Remove recovery credential",
      message:
        "You will no longer be able to unlock items with your recovery credential. If you lose access to biometrics, locked items may stay locked.",
      confirmLabel: "Remove recovery credential",
    };
  }
  const label = target === "fallback-pin" ? "PIN" : "password";
  return {
    title: `Remove fallback ${label}`,
    message: `Locked items will no longer accept this ${label}. If biometrics are not available, you may not be able to unlock them.`,
    confirmLabel: `Remove ${label}`,
  };
}

export default function SettingsModal() {
  const { showSettings, setShowSettings } = useModals();
  const { syncStatus } = useGeneral();
  const addToast = useToasts((state) => state.addToast);

  const [settings, setSettings] = useState<LockSettings | null>(null);
  const [loadError, setLoadError] = useState("");
  const [view, setView] = useState<SettingsView | null>(null);
  const [busy, setBusy] = useState(false);

  const synced = syncStatus !== syncStatusEnum.NotConnected;

  const close = useCallback(() => {
    setShowSettings(false);
    setView(null);
  }, [setShowSettings]);

  const loadSettings = useCallback(async () => {
    try {
      const next = await getLockSettings();
      setSettings(next);
      setLoadError("");
    } catch (e) {
      setLoadError(extractMessage(e, "Could not load lock settings"));
    }
  }, []);

  useEffect(() => {
    if (!showSettings) return;
    setView(null);
    void loadSettings();
  }, [showSettings, loadSettings]);

  useEffect(() => {
    if (!showSettings) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !useModals.getState().lockPrompt) close();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showSettings, close]);

  async function finishChange(
    result: LockAwareResult<void>,
    successMessage: string,
  ): Promise<boolean> {
    if (result.status === "cancelled") return false;
    if (result.status === "error") {
      handleCommandError(result.error);
      return false;
    }
    addToast({ kind: "success", message: successMessage });
    await loadSettings();
    setView(null);
    return true;
  }

  async function changeFallback(values: FallbackInput): Promise<boolean> {
    const result = await setLockCredential({
      credential_type: values.credentialType,
      credential: values.credential,
      recovery_type: values.recoveryType,
      recovery: values.recovery,
    });
    return finishChange(result, `Fallback ${credentialLabel(values.credentialType)} saved`);
  }

  async function changeBiometricRecovery(type: CredentialType, credential: string) {
    const result = await setRecoveryCredential({
      scope: "biometric",
      credential_type: type,
      credential,
    });
    return finishChange(result, "Recovery credential saved");
  }

  async function confirmRemove(target: RemoveTarget) {
    setBusy(true);
    let result: LockAwareResult<void>;
    if (target === "biometric-recovery") {
      result = await removeRecoveryCredential({ scope: "biometric" });
    } else {
      result = await removeLockCredential({
        credential_type: target === "fallback-pin" ? "pin" : "password",
      });
    }
    setBusy(false);
    const message =
      target === "biometric-recovery"
        ? "Recovery credential removed"
        : `Fallback ${target === "fallback-pin" ? "PIN" : "password"} removed`;
    await finishChange(result, message);
  }

  if (!showSettings) return null;

  const copy = view?.kind === "confirm-remove" ? removeCopy(view.target) : null;

  return (
    <div className="fixed inset-0 z-50 flex items-stretch justify-center sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm" onClick={close} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        className="relative flex h-full w-full flex-col overflow-hidden border border-slate-700 bg-slate-800 shadow-2xl sm:h-auto sm:max-h-[90vh] sm:max-w-2xl sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-700 px-5 py-4 sm:px-6">
          <div>
            <h2 id="settings-title" className="text-lg font-bold text-white">
              Settings
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">Lock and unlock options for this device</p>
          </div>
          <button
            type="button"
            onClick={close}
            title="Close settings"
            aria-label="Close settings"
            className="-m-1.5 rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-700/50 hover:text-white"
          >
            <Icon name="close" className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-6">
          {view === null && (
            <div>
              <NoRecoveryWarning synced={synced} />

              {loadError && (
                <div className="mt-4 rounded-xl border border-red-500/20 bg-red-500/10 p-3">
                  <p className="text-sm text-red-300">{loadError}</p>
                  <button
                    type="button"
                    onClick={() => void loadSettings()}
                    className="mt-2 text-xs font-medium text-red-200 underline hover:text-white"
                  >
                    Try again
                  </button>
                </div>
              )}

              {!settings && !loadError && (
                <p className="mt-4 text-sm text-slate-400">Loading lock settings...</p>
              )}

              {settings && (
                <>
                  <section className="mt-4 rounded-xl border border-slate-700 bg-slate-900/40 p-4">
                    <h3 className="text-sm font-semibold text-white">Biometric unlock</h3>
                    <div className="mt-2 flex items-center gap-2 text-sm">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          settings.biometric_available ? "bg-green-500" : "bg-red-500"
                        }`}
                      />
                      <span
                        className={
                          settings.biometric_available ? "text-green-400" : "text-red-400"
                        }
                      >
                        {settings.biometric_available ? "Available" : "Unavailable"}
                      </span>
                    </div>
                    {settings.biometric_error && (
                      <p className="mt-1 text-xs text-slate-400">{settings.biometric_error}</p>
                    )}

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-700 pt-3">
                      <div>
                        <p className="text-xs text-slate-400">Recovery credential</p>
                        <p className="mt-0.5 text-sm text-white">
                          {settings.has_biometric_recovery ? "Configured" : "Not configured"}
                          {settings.has_biometric_recovery && settings.biometric_recovery_type && (
                            <span className="text-slate-400">
                              {" "}
                              ({settings.biometric_recovery_type === "pin" ? "PIN" : "password"})
                            </span>
                          )}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500">
                          Used when biometrics are not available.
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {settings.has_biometric_recovery ? (
                          <>
                            <ActionButton
                              onClick={() => setView({ kind: "biometric-recovery" })}
                            >
                              Change recovery credential
                            </ActionButton>
                            <ActionButton
                              danger
                              onClick={() =>
                                setView({ kind: "confirm-remove", target: "biometric-recovery" })
                              }
                            >
                              Remove recovery credential
                            </ActionButton>
                          </>
                        ) : (
                          <ActionButton onClick={() => setView({ kind: "biometric-recovery" })}>
                            Set recovery credential
                          </ActionButton>
                        )}
                      </div>
                    </div>
                  </section>

                  <section className="mt-4 rounded-xl border border-slate-700 bg-slate-900/40 p-4">
                    <h3 className="text-sm font-semibold text-white">Fallback unlock</h3>
                    <p className="mt-1 text-xs text-slate-400">
                      Used when biometrics are not available.
                    </p>

                    <div className="mt-3 divide-y divide-slate-700">
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
                        <div className="flex items-center gap-2">
                          <span className="text-sm text-white">PIN</span>
                          <span
                            className={`text-xs ${
                              settings.has_fallback_pin ? "text-emerald-400" : "text-slate-500"
                            }`}
                          >
                            {settings.has_fallback_pin ? "Configured" : "Not configured"}
                          </span>
                        </div>
                        <div className="flex gap-2">
                          {settings.has_fallback_pin ? (
                            <>
                              <ActionButton
                                onClick={() =>
                                  setView({ kind: "fallback", credentialType: "pin" })
                                }
                              >
                                Change PIN
                              </ActionButton>
                              <ActionButton
                                danger
                                onClick={() =>
                                  setView({ kind: "confirm-remove", target: "fallback-pin" })
                                }
                              >
                                Remove PIN
                              </ActionButton>
                            </>
                          ) : (
                            <ActionButton
                              onClick={() => setView({ kind: "fallback", credentialType: "pin" })}
                            >
                              Set PIN
                            </ActionButton>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-3">
                        <div className="flex items-center gap-2">
                          <span className="text-sm text-white">Password</span>
                          <span
                            className={`text-xs ${
                              settings.has_fallback_password
                                ? "text-emerald-400"
                                : "text-slate-500"
                            }`}
                          >
                            {settings.has_fallback_password ? "Configured" : "Not configured"}
                          </span>
                        </div>
                        <div className="flex gap-2">
                          {settings.has_fallback_password ? (
                            <>
                              <ActionButton
                                onClick={() =>
                                  setView({ kind: "fallback", credentialType: "password" })
                                }
                              >
                                Change password
                              </ActionButton>
                              <ActionButton
                                danger
                                onClick={() =>
                                  setView({
                                    kind: "confirm-remove",
                                    target: "fallback-password",
                                  })
                                }
                              >
                                Remove password
                              </ActionButton>
                            </>
                          ) : (
                            <ActionButton
                              onClick={() =>
                                setView({ kind: "fallback", credentialType: "password" })
                              }
                            >
                              Set password
                            </ActionButton>
                          )}
                        </div>
                      </div>
                    </div>

                    {settings.has_recovery && settings.recovery_type && (
                      <p className="mt-3 text-xs text-slate-500">
                        Recovery credential: configured ({settings.recovery_type === "pin" ? "PIN" : "password"})
                      </p>
                    )}
                  </section>
                </>
              )}
            </div>
          )}

          {view?.kind === "fallback" && (
            <FallbackForm
              key={view.credentialType}
              credentialType={view.credentialType}
              hasExisting={
                view.credentialType === "pin"
                  ? !!settings?.has_fallback_pin
                  : !!settings?.has_fallback_password
              }
              synced={synced}
              onSubmit={changeFallback}
              onCancel={() => setView(null)}
            />
          )}

          {view?.kind === "biometric-recovery" && (
            <BiometricRecoveryForm
              hasExisting={!!settings?.has_biometric_recovery}
              synced={synced}
              onSubmit={changeBiometricRecovery}
              onCancel={() => setView(null)}
            />
          )}

          {view?.kind === "confirm-remove" && copy && (
            <ConfirmRemove
              title={copy.title}
              message={copy.message}
              confirmLabel={copy.confirmLabel}
              synced={synced}
              busy={busy}
              onConfirm={() => void confirmRemove(view.target)}
              onCancel={() => {
                if (!busy) setView(null);
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
