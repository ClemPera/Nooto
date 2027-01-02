import { create } from "zustand";
import { NoteContent } from "../types";
import { LockAuthAnswer, LockChallenge } from "../lib/lock";

/** An open lock prompt that submits answers back to the waiting lock helper. */
export type LockPrompt = {
  challenge: LockChallenge;
  /** Message from the last failed attempt, shown inline. */
  error: string | null;
  submit: (answer: LockAuthAnswer) => void;
  cancel: () => void;
  openSettings: () => void;
};

type ModalsStore = {
  showLogoutWorkspaceConfirm: boolean;
  showDeleteNoteConfirm: boolean;
  showSettings: boolean;
  noteIdToDelete: string | null;
  conflictNote: NoteContent | null;
  lockPrompt: LockPrompt | null;

  setShowLogoutWorkspaceConfirm: (show: boolean) => void;
  /** Opens or closes the delete confirmation modal. Pass `noteId` when opening. */
  setShowDeleteNoteConfirm: (show: boolean, noteId?: string) => void;
  setShowSettings: (show: boolean) => void;
  /** Sets the note that triggered a sync conflict, or clears it when the modal is dismissed. */
  setConflictNote: (note: NoteContent | null) => void;
  setLockPrompt: (prompt: LockPrompt | null) => void;
};

/** Store for modal visibility state and the data each modal requires. */
export const useModals = create<ModalsStore>((set) => ({
  showLogoutWorkspaceConfirm: false,
  showDeleteNoteConfirm: false,
  showSettings: false,
  noteIdToDelete: null,
  conflictNote: null,
  lockPrompt: null,

  setShowLogoutWorkspaceConfirm: (show) => set(() => ({ showLogoutWorkspaceConfirm: show })),
  setShowDeleteNoteConfirm: (show, noteId) =>
    set(() => ({ showDeleteNoteConfirm: show, noteIdToDelete: noteId ?? null })),
  setShowSettings: (show) => set(() => ({ showSettings: show })),
  setConflictNote: (note) => set(() => ({ conflictNote: note })),
  setLockPrompt: (prompt) => set(() => ({ lockPrompt: prompt })),
}));
