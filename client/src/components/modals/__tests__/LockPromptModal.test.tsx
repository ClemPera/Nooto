import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import LockPromptModal from "../LockPromptModal";
import { useModals } from "../../../store/modals";
import { useToasts } from "../../../store/toasts";
import { LockAwareResult, runLockAware } from "../../../lib/lockAuth";
import { LockAuthAnswer } from "../../../lib/lock";
import { lockRequired, makeChallenge, unauthorized } from "../../../test/lockFixtures";

type Attempt = (answer: LockAuthAnswer | null) => Promise<string>;

function resetStores() {
  useModals.setState({
    showLogoutWorkspaceConfirm: false,
    showDeleteNoteConfirm: false,
    showSettings: false,
    noteIdToDelete: null,
    conflictNote: null,
    lockPrompt: null,
  });
  useToasts.setState({ toasts: [] });
}

async function startLockedCall(attempt: Attempt) {
  let pending!: Promise<LockAwareResult<string>>;
  await act(async () => {
    pending = runLockAware(attempt);
    await Promise.resolve();
    await Promise.resolve();
  });
  return { pending };
}

beforeEach(() => {
  resetStores();
});

describe("LockPromptModal", () => {
  it("shows the reason and a numeric PIN input for fallback", async () => {
    const user = userEvent.setup();
    const challenge = makeChallenge({ reason: "Open locked item" });
    const attempt = vi
      .fn<Attempt>()
      .mockRejectedValueOnce(lockRequired(challenge))
      .mockResolvedValueOnce("opened");

    render(<LockPromptModal />);
    const { pending } = await startLockedCall(attempt);

    expect(await screen.findByText("Open locked item")).toBeInTheDocument();
    const input = screen.getByLabelText("PIN");
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveAttribute("inputmode", "numeric");

    await user.type(input, "1234");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    await expect(pending).resolves.toEqual({ status: "ok", value: "opened" });
    expect(attempt).toHaveBeenNthCalledWith(1, null);
    expect(attempt).toHaveBeenNthCalledWith(2, {
      credential: "1234",
      credential_mode: "fallback",
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("uses a password input for password credentials", async () => {
    const user = userEvent.setup();
    const challenge = makeChallenge({
      credential_type: "password",
      fallback_credential_type: "password",
    });
    const attempt = vi
      .fn<Attempt>()
      .mockRejectedValueOnce(lockRequired(challenge))
      .mockResolvedValueOnce("ok");

    render(<LockPromptModal />);
    const { pending } = await startLockedCall(attempt);

    const input = await screen.findByLabelText("Password");
    expect(input).toHaveAttribute("type", "password");
    expect(input).not.toHaveAttribute("inputmode");
    await user.type(input, "secret{Enter}");
    await expect(pending).resolves.toEqual({ status: "ok", value: "ok" });
    expect(attempt).toHaveBeenLastCalledWith({
      credential: "secret",
      credential_mode: "fallback",
    });
  });

  it("labels the input as PIN or password when either is accepted", async () => {
    const user = userEvent.setup();
    const challenge = makeChallenge({ credential_type: "either" });
    const attempt = vi
      .fn<Attempt>()
      .mockRejectedValueOnce(lockRequired(challenge))
      .mockResolvedValueOnce("ok");

    render(<LockPromptModal />);
    const { pending } = await startLockedCall(attempt);

    const input = await screen.findByLabelText("PIN or password");
    expect(input).toHaveAttribute("type", "password");
    await user.type(input, "secret{Enter}");
    await expect(pending).resolves.toEqual({ status: "ok", value: "ok" });
  });

  it("switches to recovery and sends credential_mode recovery", async () => {
    const user = userEvent.setup();
    const challenge = makeChallenge({
      primary: "fallback",
      credential_type: "pin",
      fallback_credential_type: "pin",
      recovery_available: true,
      recovery_credential_type: "password",
    });
    const attempt = vi
      .fn<Attempt>()
      .mockRejectedValueOnce(lockRequired(challenge))
      .mockResolvedValueOnce("opened");

    render(<LockPromptModal />);
    const { pending } = await startLockedCall(attempt);

    await user.click(await screen.findByRole("button", { name: "Use recovery" }));
    const input = screen.getByLabelText("Password");
    expect(input).not.toHaveAttribute("inputmode");
    await user.type(input, "recovery-pass");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    await expect(pending).resolves.toEqual({ status: "ok", value: "opened" });
    expect(attempt).toHaveBeenLastCalledWith({
      credential: "recovery-pass",
      credential_mode: "recovery",
    });
  });

  it("switches back to fallback from a recovery prompt", async () => {
    const user = userEvent.setup();
    const challenge = makeChallenge({
      primary: "recovery",
      credential_type: "password",
      fallback_available: true,
      fallback_credential_type: "pin",
      recovery_available: true,
      recovery_credential_type: "password",
    });
    const attempt = vi
      .fn<Attempt>()
      .mockRejectedValueOnce(lockRequired(challenge))
      .mockResolvedValueOnce("opened");

    render(<LockPromptModal />);
    const { pending } = await startLockedCall(attempt);

    await screen.findByLabelText("Password");
    await user.click(screen.getByRole("button", { name: "Use fallback" }));
    const input = screen.getByLabelText("PIN");
    expect(input).toHaveAttribute("inputmode", "numeric");
    await user.type(input, "4321");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    await expect(pending).resolves.toEqual({ status: "ok", value: "opened" });
    expect(attempt).toHaveBeenLastCalledWith({
      credential: "4321",
      credential_mode: "fallback",
    });
  });

  it("shows a wrong-credential error inline, clears the input and retries", async () => {
    const user = userEvent.setup();
    const challenge = makeChallenge();
    const attempt = vi
      .fn<Attempt>()
      .mockRejectedValueOnce(lockRequired(challenge))
      .mockRejectedValueOnce(unauthorized("Incorrect PIN or password"))
      .mockResolvedValueOnce("opened");

    render(<LockPromptModal />);
    const { pending } = await startLockedCall(attempt);

    const input = await screen.findByLabelText("PIN");
    await user.type(input, "1111");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Incorrect PIN or password");
    await waitFor(() => expect(screen.getByLabelText("PIN")).toHaveValue(""));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.type(screen.getByLabelText("PIN"), "2222");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    await expect(pending).resolves.toEqual({ status: "ok", value: "opened" });
    expect(attempt).toHaveBeenNthCalledWith(2, {
      credential: "1111",
      credential_mode: "fallback",
    });
    expect(attempt).toHaveBeenNthCalledWith(3, {
      credential: "2222",
      credential_mode: "fallback",
    });
    expect(useToasts.getState().toasts).toHaveLength(0);
  });

  it("submits on Enter", async () => {
    const user = userEvent.setup();
    const attempt = vi
      .fn<Attempt>()
      .mockRejectedValueOnce(lockRequired(makeChallenge()))
      .mockResolvedValueOnce("opened");

    render(<LockPromptModal />);
    const { pending } = await startLockedCall(attempt);

    const input = await screen.findByLabelText("PIN");
    await user.type(input, "1234{Enter}");

    await expect(pending).resolves.toEqual({ status: "ok", value: "opened" });
    expect(attempt).toHaveBeenLastCalledWith({
      credential: "1234",
      credential_mode: "fallback",
    });
  });

  it("cancels without a toast", async () => {
    const user = userEvent.setup();
    const attempt = vi.fn<Attempt>().mockRejectedValueOnce(lockRequired(makeChallenge()));

    render(<LockPromptModal />);
    const { pending } = await startLockedCall(attempt);

    await user.click(await screen.findByRole("button", { name: "Cancel" }));

    await expect(pending).resolves.toEqual({ status: "cancelled" });
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(useToasts.getState().toasts).toHaveLength(0);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(useModals.getState().lockPrompt).toBeNull();
  });

  it("opens Settings when setup is required", async () => {
    const user = userEvent.setup();
    const challenge = makeChallenge({
      primary: "none",
      credential_type: "none",
      fallback_available: false,
      fallback_credential_type: "none",
      setup_required: true,
    });
    const attempt = vi.fn<Attempt>().mockRejectedValueOnce(lockRequired(challenge));

    render(<LockPromptModal />);
    const { pending } = await startLockedCall(attempt);

    expect(
      await screen.findByText(/No unlock method is configured and biometrics are not available/i),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open Settings" }));

    await expect(pending).resolves.toEqual({ status: "cancelled" });
    expect(useModals.getState().showSettings).toBe(true);
    expect(useModals.getState().lockPrompt).toBeNull();
    expect(useToasts.getState().toasts).toHaveLength(0);
  });

  it("closes on Escape", async () => {
    const user = userEvent.setup();
    const attempt = vi.fn<Attempt>().mockRejectedValueOnce(lockRequired(makeChallenge()));

    render(<LockPromptModal />);
    const { pending } = await startLockedCall(attempt);

    await screen.findByLabelText("PIN");
    await user.keyboard("{Escape}");

    await expect(pending).resolves.toEqual({ status: "cancelled" });
    expect(useModals.getState().lockPrompt).toBeNull();
  });
});
