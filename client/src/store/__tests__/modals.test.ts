import { describe, it, expect, beforeEach, vi } from "vitest";
import { useModals, LockPrompt } from "../modals";
import { NoteContent } from "../../types";
import { makeChallenge } from "../../test/lockFixtures";

const mockNote: NoteContent = {
  id: "note-1",
  title: "Test Note",
  parent_id: null,
  is_folder: false,
  folder_open: false,
  pinned: false,
  content: "hello",
  updated_at: new Date(),
  deleted: false,
  locked: false,
};

function makePrompt(): LockPrompt {
  return {
    challenge: makeChallenge(),
    error: null,
    submit: vi.fn(),
    cancel: vi.fn(),
    openSettings: vi.fn(),
  };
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

describe("useModals", () => {
  it("starts with all modals closed", () => {
    const state = useModals.getState();
    expect(state.showLogoutWorkspaceConfirm).toBe(false);
    expect(state.showDeleteNoteConfirm).toBe(false);
    expect(state.showSettings).toBe(false);
    expect(state.noteIdToDelete).toBeNull();
    expect(state.conflictNote).toBeNull();
    expect(state.lockPrompt).toBeNull();
  });

  it("shows and hides logout workspace confirm", () => {
    useModals.getState().setShowLogoutWorkspaceConfirm(true);
    expect(useModals.getState().showLogoutWorkspaceConfirm).toBe(true);

    useModals.getState().setShowLogoutWorkspaceConfirm(false);
    expect(useModals.getState().showLogoutWorkspaceConfirm).toBe(false);
  });

  it("shows and hides delete note confirm with a note id", () => {
    useModals.getState().setShowDeleteNoteConfirm(true, "note-42");
    const state = useModals.getState();
    expect(state.showDeleteNoteConfirm).toBe(true);
    expect(state.noteIdToDelete).toBe("note-42");
  });

  it("clears note id when hiding delete confirm without id", () => {
    useModals.getState().setShowDeleteNoteConfirm(true, "note-42");
    useModals.getState().setShowDeleteNoteConfirm(false);
    const state = useModals.getState();
    expect(state.showDeleteNoteConfirm).toBe(false);
    expect(state.noteIdToDelete).toBeNull();
  });

  it("shows and hides settings", () => {
    useModals.getState().setShowSettings(true);
    expect(useModals.getState().showSettings).toBe(true);

    useModals.getState().setShowSettings(false);
    expect(useModals.getState().showSettings).toBe(false);
  });

  it("sets and clears the lock prompt", () => {
    const prompt = makePrompt();
    useModals.getState().setLockPrompt(prompt);
    expect(useModals.getState().lockPrompt).toBe(prompt);

    useModals.getState().setLockPrompt(null);
    expect(useModals.getState().lockPrompt).toBeNull();
  });

  it("sets and clears conflict note", () => {
    useModals.getState().setConflictNote(mockNote);
    expect(useModals.getState().conflictNote).toEqual(mockNote);

    useModals.getState().setConflictNote(null);
    expect(useModals.getState().conflictNote).toBeNull();
  });
});
