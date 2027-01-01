import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { invoke } from "@tauri-apps/api/core";
import SettingsModal from "../SettingsModal";
import LockPromptModal from "../LockPromptModal";
import { syncStatusEnum, useGeneral } from "../../../store/general";
import { useModals } from "../../../store/modals";
import { useToasts } from "../../../store/toasts";
import { makeChallenge, makeSettings, lockRequired } from "../../../test/lockFixtures";
import { LockSettings } from "../../../lib/lock";

type Handler = (args?: unknown) => unknown;

function respond(handlers: Record<string, Handler>) {
  vi.mocked(invoke).mockImplementation((cmd: string, args?: unknown) =>
    Promise.resolve().then(() => {
      const handler = handlers[cmd];
      return handler ? handler(args) : undefined;
    }),
  );
}

function resetStores(syncStatus = syncStatusEnum.Synched) {
  useModals.setState({
    showLogoutWorkspaceConfirm: false,
    showDeleteNoteConfirm: false,
    showSettings: true,
    noteIdToDelete: null,
    conflictNote: null,
    lockPrompt: null,
  });
  useToasts.setState({ toasts: [] });
  useGeneral.setState({
    workspace: { id: 1, workspace_name: "test" },
    allWorkspaces: [],
    notes: [],
    syncStatus,
    versionMismatch: null,
  });
}

function renderSettings() {
  return render(
    <>
      <SettingsModal />
      <LockPromptModal />
    </>,
  );
}

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  resetStores();
});

describe("SettingsModal", () => {
  it("loads lock settings and shows biometric status, rows and synced warning", async () => {
    const settings = makeSettings({
      biometric_available: false,
      biometric_error: "No biometric sensor detected",
      has_fallback_pin: true,
      has_fallback_password: false,
      has_recovery: true,
      recovery_type: "password",
      has_biometric_recovery: true,
      biometric_recovery_type: "pin",
    });
    respond({ get_lock_settings: () => settings });

    renderSettings();

    expect(await screen.findByText("Unavailable")).toBeInTheDocument();
    expect(screen.getByText("No biometric sensor detected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change PIN" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove PIN" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Set password" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change recovery credential" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove recovery credential" })).toBeInTheDocument();
    expect(screen.getByText(/clear local account data and log in again to resync/)).toBeInTheDocument();
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("get_lock_settings");
  });

  it("shows the local-only warning when not connected to sync", async () => {
    resetStores(syncStatusEnum.NotConnected);
    respond({ get_lock_settings: () => makeSettings() });

    renderSettings();

    expect(
      await screen.findByText(/This workspace only exists on this device, so everything in it will be lost/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/clear local account data/)).not.toBeInTheDocument();
  });

  it("shows Available when biometrics work", async () => {
    respond({ get_lock_settings: () => makeSettings({ biometric_available: true }) });

    renderSettings();

    expect(await screen.findByText("Available")).toBeInTheDocument();
  });

  it("validates fallback PIN and password rules and confirmation", async () => {
    const user = userEvent.setup();
    respond({ get_lock_settings: () => makeSettings() });

    renderSettings();
    await screen.findByText("Fallback unlock");
    await user.click(screen.getByRole("button", { name: "Set PIN" }));

    await user.type(screen.getByLabelText("Fallback PIN"), "12a");
    await user.type(screen.getByLabelText("Confirm fallback PIN"), "12a");
    await user.type(screen.getByLabelText("Recovery password"), "abcd");
    await user.type(screen.getByLabelText("Confirm recovery password"), "abcd");
    await user.click(screen.getByRole("button", { name: "Save fallback PIN" }));

    expect(screen.getByText("PIN must contain only digits")).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Fallback PIN"));
    await user.type(screen.getByLabelText("Fallback PIN"), "123");
    await user.click(screen.getByRole("button", { name: "Save fallback PIN" }));
    expect(screen.getByText("PIN must be at least 4 digits")).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Fallback PIN"));
    await user.type(screen.getByLabelText("Fallback PIN"), "1234");
    await user.clear(screen.getByLabelText("Confirm fallback PIN"));
    await user.type(screen.getByLabelText("Confirm fallback PIN"), "12345");
    await user.click(screen.getByRole("button", { name: "Save fallback PIN" }));
    expect(screen.getByText("PINs do not match")).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Recovery password"));
    await user.type(screen.getByLabelText("Recovery password"), "abc");
    await user.clear(screen.getByLabelText("Confirm recovery password"));
    await user.type(screen.getByLabelText("Confirm recovery password"), "abc");
    await user.click(screen.getByRole("button", { name: "Save fallback PIN" }));
    expect(screen.getByText("Password must be at least 4 characters")).toBeInTheDocument();

    expect(vi.mocked(invoke)).not.toHaveBeenCalledWith("set_lock_credential", expect.anything());
  });

  it("requires a recovery credential and rejects one identical to the fallback credential", async () => {
    const user = userEvent.setup();
    respond({ get_lock_settings: () => makeSettings() });

    renderSettings();
    await screen.findByText("Fallback unlock");
    await user.click(screen.getByRole("button", { name: "Set PIN" }));

    await user.type(screen.getByLabelText("Fallback PIN"), "1234");
    await user.type(screen.getByLabelText("Confirm fallback PIN"), "1234");
    await user.click(screen.getByRole("button", { name: "Save fallback PIN" }));
    expect(screen.getByText("Recovery credential is required")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "PIN" }));
    await user.type(screen.getByLabelText("Recovery PIN"), "1234");
    await user.type(screen.getByLabelText("Confirm recovery PIN"), "1234");
    await user.click(screen.getByRole("button", { name: "Save fallback PIN" }));
    expect(
      screen.getByText("Recovery credential must be different from the fallback credential"),
    ).toBeInTheDocument();

    expect(vi.mocked(invoke)).not.toHaveBeenCalledWith("set_lock_credential", expect.anything());
  });

  it("sets a fallback credential with a recovery credential and refreshes settings", async () => {
    const user = userEvent.setup();
    let currentSettings: LockSettings = makeSettings();
    let loadCount = 0;
    let savedArgs: unknown;
    respond({
      get_lock_settings: () => {
        loadCount += 1;
        return currentSettings;
      },
      set_lock_credential: (args) => {
        savedArgs = args;
        currentSettings = makeSettings({
          has_fallback_pin: true,
          has_recovery: true,
          recovery_type: "password",
        });
        return null;
      },
    });

    renderSettings();
    await screen.findByText("Fallback unlock");
    await user.click(screen.getByRole("button", { name: "Set PIN" }));

    expect(screen.getByText(/clear local account data/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Fallback PIN"), "1234");
    await user.type(screen.getByLabelText("Confirm fallback PIN"), "1234");
    await user.type(screen.getByLabelText("Recovery password"), "abcd");
    await user.type(screen.getByLabelText("Confirm recovery password"), "abcd");
    await user.click(screen.getByRole("button", { name: "Save fallback PIN" }));

    await waitFor(() => expect(savedArgs).toEqual({
      credential_type: "pin",
      credential: "1234",
      recovery_type: "password",
      recovery: "abcd",
    }));
    await waitFor(() => expect(loadCount).toBe(2));
    await waitFor(() => expect(screen.getByText("Fallback unlock")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Change PIN" })).toBeInTheDocument();
    expect(useToasts.getState().toasts[0]).toMatchObject({
      kind: "success",
      message: "Fallback PIN saved",
    });
  });

  it("verifies the current credential through lock_required before changing a fallback credential", async () => {
    const user = userEvent.setup();
    const settings = makeSettings({ has_fallback_pin: true });
    const challenge = makeChallenge({ reason: "Change lock settings" });
    const calls: Array<Record<string, unknown>> = [];
    respond({
      get_lock_settings: () => settings,
      set_lock_credential: (args) => {
        const a = args as Record<string, unknown>;
        calls.push(a);
        if (!a.current_credential) return Promise.reject(lockRequired(challenge));
        return null;
      },
    });

    renderSettings();
    await screen.findByText("Fallback unlock");
    await user.click(screen.getByRole("button", { name: "Change PIN" }));
    await user.type(screen.getByLabelText("Fallback PIN"), "1234");
    await user.type(screen.getByLabelText("Confirm fallback PIN"), "1234");
    await user.type(screen.getByLabelText("Recovery password"), "abcd");
    await user.type(screen.getByLabelText("Confirm recovery password"), "abcd");
    await user.click(screen.getByRole("button", { name: "Save fallback PIN" }));

    expect(await screen.findByText("Change lock settings")).toBeInTheDocument();
    await user.type(screen.getByLabelText("PIN"), "9999");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[0]).toEqual({
      credential_type: "pin",
      credential: "1234",
      recovery_type: "password",
      recovery: "abcd",
    });
    expect(calls[1]).toEqual({
      credential_type: "pin",
      credential: "1234",
      recovery_type: "password",
      recovery: "abcd",
      current_credential: "9999",
    });
    await waitFor(() =>
      expect(useToasts.getState().toasts).toEqual([
        expect.objectContaining({ kind: "success", message: "Fallback PIN saved" }),
      ]),
    );
  });

  it("aborts the change without a toast when the credential prompt is cancelled", async () => {
    const user = userEvent.setup();
    const settings = makeSettings({ has_fallback_pin: true });
    const calls: unknown[] = [];
    respond({
      get_lock_settings: () => settings,
      set_lock_credential: (args) => {
        calls.push(args);
        return Promise.reject(lockRequired(makeChallenge({ reason: "Change lock settings" })));
      },
    });

    renderSettings();
    await screen.findByText("Fallback unlock");
    await user.click(screen.getByRole("button", { name: "Change PIN" }));
    await user.type(screen.getByLabelText("Fallback PIN"), "1234");
    await user.type(screen.getByLabelText("Confirm fallback PIN"), "1234");
    await user.type(screen.getByLabelText("Recovery password"), "abcd");
    await user.type(screen.getByLabelText("Confirm recovery password"), "abcd");
    await user.click(screen.getByRole("button", { name: "Save fallback PIN" }));

    await screen.findByText("Change lock settings");
    const promptDialog = screen.getByRole("dialog", { name: "Authentication required" });
    await user.click(within(promptDialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(useModals.getState().lockPrompt).toBeNull());
    expect(calls).toHaveLength(1);
    expect(useToasts.getState().toasts).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Save fallback PIN" })).toBeInTheDocument();
  });

  it("asks for confirmation before removing a fallback PIN", async () => {
    const user = userEvent.setup();
    const settings = makeSettings({ has_fallback_pin: true });
    const removeCalls: unknown[] = [];
    respond({
      get_lock_settings: () => settings,
      remove_lock_credential: (args) => {
        removeCalls.push(args);
        return null;
      },
    });

    renderSettings();
    await screen.findByText("Fallback unlock");
    await user.click(screen.getByRole("button", { name: "Remove PIN" }));

    expect(screen.getByText(/Locked items will no longer accept this PIN/)).toBeInTheDocument();
    expect(removeCalls).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Fallback unlock")).toBeInTheDocument();
    expect(removeCalls).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "Remove PIN" }));
    await user.click(screen.getByRole("button", { name: "Remove PIN" }));

    await waitFor(() => expect(removeCalls).toEqual([{ credential_type: "pin" }]));
    await waitFor(() =>
      expect(useToasts.getState().toasts[0]).toMatchObject({
        kind: "success",
        message: "Fallback PIN removed",
      }),
    );
  });

  it("removes the biometric recovery credential after confirmation", async () => {
    const user = userEvent.setup();
    const settings = makeSettings({
      has_biometric_recovery: true,
      biometric_recovery_type: "password",
    });
    const removeCalls: unknown[] = [];
    respond({
      get_lock_settings: () => settings,
      remove_recovery_credential: (args) => {
        removeCalls.push(args);
        return null;
      },
    });

    renderSettings();
    await screen.findByText("Fallback unlock");
    await user.click(screen.getByRole("button", { name: "Remove recovery credential" }));

    expect(screen.getByText(/You will no longer be able to unlock items with your recovery credential/)).toBeInTheDocument();
    expect(removeCalls).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "Remove recovery credential" }));

    await waitFor(() => expect(removeCalls).toEqual([{ scope: "biometric" }]));
    await waitFor(() =>
      expect(useToasts.getState().toasts[0]).toMatchObject({
        kind: "success",
        message: "Recovery credential removed",
      }),
    );
  });

  it("sets a biometric recovery credential after validation", async () => {
    const user = userEvent.setup();
    let savedArgs: unknown;
    respond({
      get_lock_settings: () => makeSettings(),
      set_recovery_credential: (args) => {
        savedArgs = args;
        return null;
      },
    });

    renderSettings();
    await screen.findByText("Fallback unlock");
    await user.click(screen.getByRole("button", { name: "Set recovery credential" }));

    await user.click(screen.getByRole("button", { name: "Save recovery credential" }));
    expect(screen.getByText("Recovery credential is required")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "PIN" }));
    await user.type(screen.getByLabelText("Recovery PIN"), "12");
    await user.type(screen.getByLabelText("Confirm recovery PIN"), "12");
    await user.click(screen.getByRole("button", { name: "Save recovery credential" }));
    expect(screen.getByText("PIN must be at least 4 digits")).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Recovery PIN"));
    await user.type(screen.getByLabelText("Recovery PIN"), "1234");
    await user.clear(screen.getByLabelText("Confirm recovery PIN"));
    await user.type(screen.getByLabelText("Confirm recovery PIN"), "4321");
    await user.click(screen.getByRole("button", { name: "Save recovery credential" }));
    expect(screen.getByText("Recovery credentials do not match")).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Confirm recovery PIN"));
    await user.type(screen.getByLabelText("Confirm recovery PIN"), "1234");
    await user.click(screen.getByRole("button", { name: "Save recovery credential" }));

    await waitFor(() =>
      expect(savedArgs).toEqual({
        scope: "biometric",
        credential_type: "pin",
        credential: "1234",
      }),
    );
    await waitFor(() =>
      expect(useToasts.getState().toasts[0]).toMatchObject({
        kind: "success",
        message: "Recovery credential saved",
      }),
    );
  });

  it("shows a toast when the backend rejects a change", async () => {
    const user = userEvent.setup();
    respond({
      get_lock_settings: () => makeSettings(),
      set_recovery_credential: () =>
        Promise.reject({ kind: "invalid_input", message: "Credential already in use" }),
    });

    renderSettings();
    await screen.findByText("Fallback unlock");
    await user.click(screen.getByRole("button", { name: "Set recovery credential" }));
    await user.type(screen.getByLabelText("Recovery password"), "abcd");
    await user.type(screen.getByLabelText("Confirm recovery password"), "abcd");
    await user.click(screen.getByRole("button", { name: "Save recovery credential" }));

    await waitFor(() =>
      expect(useToasts.getState().toasts[0]).toMatchObject({
        kind: "invalid_input",
        message: "Credential already in use",
      }),
    );
    expect(screen.getByRole("button", { name: "Save recovery credential" })).toBeInTheDocument();
  });

  it("closes with the close button and Escape", async () => {
    const user = userEvent.setup();
    respond({ get_lock_settings: () => makeSettings() });

    const { unmount } = renderSettings();
    await screen.findByText("Fallback unlock");
    await user.click(screen.getByRole("button", { name: "Close settings" }));
    expect(useModals.getState().showSettings).toBe(false);
    unmount();

    resetStores();
    vi.mocked(invoke).mockReset();
    respond({ get_lock_settings: () => makeSettings() });
    renderSettings();
    await screen.findByText("Fallback unlock");
    await user.keyboard("{Escape}");
    expect(useModals.getState().showSettings).toBe(false);
  });
});
