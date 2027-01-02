import { describe, it, expect, vi, beforeEach } from "vitest";
import { runLockAware, runWithCurrentCredential } from "../lockAuth";
import { useModals } from "../../store/modals";
import { makeChallenge, lockRequired, unauthorized } from "../../test/lockFixtures";

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  useModals.setState({
    showLogoutWorkspaceConfirm: false,
    showDeleteNoteConfirm: false,
    showSettings: false,
    noteIdToDelete: null,
    conflictNote: null,
    lockPrompt: null,
  });
});

describe("runLockAware", () => {
  it("returns the value without prompting when the command succeeds", async () => {
    const run = vi.fn().mockResolvedValue("value");
    const result = await runLockAware(run);
    expect(result).toEqual({ status: "ok", value: "value" });
    expect(run).toHaveBeenCalledWith(null);
    expect(useModals.getState().lockPrompt).toBeNull();
  });

  it("returns error for non-lock errors", async () => {
    const error = { kind: "not_found", message: "missing" };
    const run = vi.fn().mockRejectedValue(error);
    const result = await runLockAware(run);
    expect(result).toEqual({ status: "error", error });
    expect(useModals.getState().lockPrompt).toBeNull();
  });

  it("prompts on lock_required and retries with the submitted credential", async () => {
    const challenge = makeChallenge();
    const run = vi
      .fn()
      .mockRejectedValueOnce(lockRequired(challenge))
      .mockResolvedValueOnce("value");

    const pending = runLockAware(run);
    await flush();

    const prompt = useModals.getState().lockPrompt;
    expect(prompt?.challenge).toBe(challenge);
    prompt!.submit({ credential: "1234", credential_mode: "fallback" });

    await expect(pending).resolves.toEqual({ status: "ok", value: "value" });
    expect(run).toHaveBeenLastCalledWith({ credential: "1234", credential_mode: "fallback" });
    expect(useModals.getState().lockPrompt).toBeNull();
  });

  it("keeps the prompt open with an inline error after an unauthorized retry", async () => {
    const challenge = makeChallenge();
    const run = vi
      .fn()
      .mockRejectedValueOnce(lockRequired(challenge))
      .mockRejectedValueOnce(unauthorized("Incorrect PIN or password"))
      .mockResolvedValueOnce("value");

    const pending = runLockAware(run);
    await flush();
    useModals.getState().lockPrompt!.submit({ credential: "1111", credential_mode: "fallback" });
    await flush();

    const retryPrompt = useModals.getState().lockPrompt;
    expect(retryPrompt?.challenge).toBe(challenge);
    expect(retryPrompt?.error).toBe("Incorrect PIN or password");
    retryPrompt!.submit({ credential: "2222", credential_mode: "fallback" });

    await expect(pending).resolves.toEqual({ status: "ok", value: "value" });
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("returns cancelled and clears the prompt when aborted", async () => {
    const run = vi.fn().mockRejectedValue(lockRequired(makeChallenge()));
    const pending = runLockAware(run);
    await flush();

    useModals.getState().lockPrompt!.cancel();

    await expect(pending).resolves.toEqual({ status: "cancelled" });
    expect(useModals.getState().lockPrompt).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("opens Settings and cancels when requested from the prompt", async () => {
    const run = vi.fn().mockRejectedValue(lockRequired(makeChallenge()));
    const pending = runLockAware(run);
    await flush();

    useModals.getState().lockPrompt!.openSettings();

    await expect(pending).resolves.toEqual({ status: "cancelled" });
    expect(useModals.getState().showSettings).toBe(true);
    expect(useModals.getState().lockPrompt).toBeNull();
  });

  it("returns error for unexpected failures during the retry", async () => {
    const error = { kind: "internal", message: "boom" };
    const run = vi
      .fn()
      .mockRejectedValueOnce(lockRequired(makeChallenge()))
      .mockRejectedValueOnce(error);

    const pending = runLockAware(run);
    await flush();
    useModals.getState().lockPrompt!.submit({ credential: "1234", credential_mode: "fallback" });

    await expect(pending).resolves.toEqual({ status: "error", error });
    expect(useModals.getState().lockPrompt).toBeNull();
  });
});

describe("runWithCurrentCredential", () => {
  it("maps the submitted credential to current_credential", async () => {
    const call = vi
      .fn()
      .mockRejectedValueOnce(lockRequired(makeChallenge({ reason: "Change lock settings" })))
      .mockResolvedValueOnce(undefined);

    const pending = runWithCurrentCredential(call);
    await flush();
    useModals.getState().lockPrompt!.submit({ credential: "9999", credential_mode: "fallback" });

    await expect(pending).resolves.toEqual({ status: "ok", value: undefined });
    expect(call).toHaveBeenNthCalledWith(1, null);
    expect(call).toHaveBeenNthCalledWith(2, "9999");
  });
});
