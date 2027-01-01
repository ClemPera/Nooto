import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { invoke } from "@tauri-apps/api/core";
import AccountMenu from "../AccountMenu";
import { syncStatusEnum, useGeneral } from "../../../store/general";
import { useModals } from "../../../store/modals";

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation((cmd: string) => {
    if (cmd === "get_version") return Promise.resolve("0.4.0");
    return Promise.resolve(undefined);
  });
  useGeneral.setState({
    workspace: { id: 1, workspace_name: "test" },
    allWorkspaces: [],
    notes: [],
    syncStatus: syncStatusEnum.Synched,
    versionMismatch: null,
  });
  useModals.setState({
    showLogoutWorkspaceConfirm: false,
    showDeleteNoteConfirm: false,
    showSettings: false,
    noteIdToDelete: null,
    conflictNote: null,
    lockPrompt: null,
  });
});

describe("AccountMenu settings entry", () => {
  it("places the settings gear on the sync status row, aligned right", async () => {
    render(<AccountMenu />);

    const gear = screen.getByRole("button", { name: "Settings" });
    const syncRow = screen.getByText("Synched").parentElement!;
    expect(syncRow).toContainElement(gear);
    expect(gear.className).toContain("ml-auto");
    expect(await screen.findByText("version: 0.4.0")).toBeInTheDocument();
  });

  it("opens the Settings modal when clicked", async () => {
    const user = userEvent.setup();
    render(<AccountMenu />);

    await user.click(screen.getByRole("button", { name: "Settings" }));

    expect(useModals.getState().showSettings).toBe(true);
  });
});
