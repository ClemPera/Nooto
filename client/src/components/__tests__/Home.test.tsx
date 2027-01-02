import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { invoke } from "@tauri-apps/api/core";
import Home from "../Home";
import LockPromptModal from "../modals/LockPromptModal";
import { syncStatusEnum, useGeneral } from "../../store/general";
import { useModals } from "../../store/modals";
import { useToasts } from "../../store/toasts";
import { Note, NoteContent, Workspace } from "../../types";
import { lockRequired, makeChallenge } from "../../test/lockFixtures";

const workspace: Workspace = { id: 1, workspace_name: "test" };

function makeNote(overrides: Partial<Note> = {}): Note {
  return {
    id: "note-1",
    title: "Latest Note",
    parent_id: null,
    is_folder: false,
    folder_open: false,
    pinned: false,
    updated_at: new Date(),
    deleted: false,
    locked: false,
    ...overrides,
  };
}

function makeNoteContent(note: Note): NoteContent {
  return { ...note, content: "" };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function respond(handlers: Record<string, (args?: unknown) => unknown>) {
  vi.mocked(invoke).mockImplementation((cmd: string, args?: unknown) => {
    const handler = handlers[cmd];
    if (!handler) return Promise.resolve(undefined);
    return Promise.resolve(handler(args));
  });
}

async function flushAsync() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  useGeneral.setState({
    workspace,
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
  useToasts.setState({ toasts: [] });
});

describe("Home note opening", () => {
  it("waits for note metadata before opening the latest note", async () => {
    const metadata = deferred<Note[]>();
    const note = makeNote();
    const mInvoke = vi.mocked(invoke);
    respond({
      get_all_notes_metadata: () => metadata.promise,
      get_latest_note_id: () => note.id,
      get_note: () => makeNoteContent(note),
      get_version: () => "0.4.0",
    });

    render(<Home />);
    await flushAsync();

    expect(mInvoke).not.toHaveBeenCalledWith("get_latest_note_id");
    metadata.resolve([note]);

    expect(await screen.findByDisplayValue("Latest Note")).toBeInTheDocument();
  });

  it("waits for note metadata before opening a newly created note", async () => {
    const user = userEvent.setup();
    const created = makeNote({ id: "new-note", title: "New Note" });
    const refresh = deferred<Note[]>();
    let metadataCalls = 0;
    const mInvoke = vi.mocked(invoke);
    respond({
      get_all_notes_metadata: () => {
        metadataCalls += 1;
        return metadataCalls === 1 ? [] : refresh.promise;
      },
      get_latest_note_id: () => null,
      create_note: () => created.id,
      get_note: () => makeNoteContent(created),
      get_version: () => "0.4.0",
    });

    render(<Home />);
    await flushAsync();
    await user.click(await screen.findByTitle("New Note"));
    await flushAsync();

    expect(mInvoke).not.toHaveBeenCalledWith("get_note", { id: created.id });
    refresh.resolve([created]);

    expect(await screen.findByDisplayValue("New Note")).toBeInTheDocument();
  });

  it("keeps the note the user selected while the latest note request is pending", async () => {
    const user = userEvent.setup();
    const latest = makeNote();
    const selected = makeNote({ id: "note-2", title: "Selected Note" });
    const latestResponse = deferred<string>();
    respond({
      get_all_notes_metadata: () => [latest, selected],
      get_latest_note_id: () => latestResponse.promise,
      get_note: (args) =>
        makeNoteContent((args as { id: string }).id === selected.id ? selected : latest),
      get_version: () => "0.4.0",
    });

    render(<Home />);
    await flushAsync();
    await user.click(await screen.findByText("Selected Note"));
    expect(await screen.findByDisplayValue("Selected Note")).toBeInTheDocument();

    latestResponse.resolve(latest.id);
    await flushAsync();

    expect(screen.getByDisplayValue("Selected Note")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("Latest Note")).not.toBeInTheDocument();
  });

  it("opens created notes and folders and closes the sidebar", async () => {
    const user = userEvent.setup();
    const createdNote = makeNote({ id: "new-note", title: "New Note" });
    const createdFolder = makeNote({ id: "new-folder", title: "New Folder", is_folder: true });
    let notes: Note[] = [];
    respond({
      get_all_notes_metadata: () => notes,
      get_latest_note_id: () => null,
      create_note: () => {
        notes = [createdFolder, createdNote];
        return createdNote.id;
      },
      create_folder: () => {
        notes = [createdFolder];
        return createdFolder.id;
      },
      get_note: (args) => {
        const id = (args as { id: string }).id;
        return makeNoteContent(id === createdFolder.id ? createdFolder : createdNote);
      },
      get_version: () => "0.4.0",
    });

    render(<Home />);
    await flushAsync();
    const sidebar = screen.getByRole("heading", { name: "Nooto" }).closest("div.w-80")!;
    expect(sidebar).not.toHaveClass("translate-x-0");

    await user.click(screen.getByTitle("Menu"));
    expect(sidebar).toHaveClass("translate-x-0");
    await user.click(within(sidebar as HTMLElement).getByTitle("New Folder"));
    expect(await screen.findByDisplayValue("New Folder")).toBeInTheDocument();
    expect(sidebar).not.toHaveClass("translate-x-0");

    await user.click(screen.getByTitle("Menu"));
    expect(sidebar).toHaveClass("translate-x-0");
    await user.click(within(sidebar as HTMLElement).getByTitle("New Note"));
    expect(await screen.findByDisplayValue("New Note")).toBeInTheDocument();
    expect(sidebar).not.toHaveClass("translate-x-0");
  });

  it("clears the current note when switching to another tab", async () => {
    const user = userEvent.setup();
    const note = makeNote();
    respond({
      get_all_notes_metadata: () => [note],
      get_latest_note_id: () => note.id,
      get_note: () => makeNoteContent(note),
      get_version: () => "0.4.0",
    });

    render(<Home />);
    expect(await screen.findByDisplayValue("Latest Note")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Trash/ }));

    expect(screen.queryByDisplayValue("Latest Note")).not.toBeInTheDocument();
  });
});

describe("Home lock prompts", () => {
  it("prompts for a credential when opening a locked note and retries get_note", async () => {
    const user = userEvent.setup();
    const note = makeNote();
    const challenge = makeChallenge({ reason: "Open locked item" });
    const calls: Array<Record<string, unknown>> = [];
    respond({
      get_all_notes_metadata: () => [note],
      get_latest_note_id: () => note.id,
      get_note: (args) => {
        const a = args as Record<string, unknown>;
        calls.push(a);
        if (!a.credential) return Promise.reject(lockRequired(challenge));
        return makeNoteContent(note);
      },
      get_version: () => "0.4.0",
    });

    render(
      <>
        <Home />
        <LockPromptModal />
      </>,
    );

    const input = await screen.findByLabelText("PIN");
    expect(screen.getByText("Open locked item")).toBeInTheDocument();
    await user.type(input, "4321");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByDisplayValue("Latest Note")).toBeInTheDocument();
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual({ id: note.id });
    expect(calls[1]).toEqual({
      id: note.id,
      credential: "4321",
      credential_mode: "fallback",
    });
    expect(useToasts.getState().toasts).toHaveLength(0);
  });

  it("leaves the current note open when the lock prompt is cancelled", async () => {
    const user = userEvent.setup();
    const openNote = makeNote({ id: "note-1", title: "Open Note" });
    const lockedNote = makeNote({ id: "note-2", title: "Locked Note" });
    respond({
      get_all_notes_metadata: () => [openNote, lockedNote],
      get_latest_note_id: () => openNote.id,
      get_note: (args) => {
        const a = args as Record<string, unknown>;
        if (a.id === lockedNote.id) {
          return Promise.reject(lockRequired(makeChallenge({ reason: "Open locked item" })));
        }
        return makeNoteContent(openNote);
      },
      get_version: () => "0.4.0",
    });

    render(
      <>
        <Home />
        <LockPromptModal />
      </>,
    );

    expect(await screen.findByDisplayValue("Open Note")).toBeInTheDocument();
    await user.click(screen.getByText("Locked Note"));
    await screen.findByText("Open locked item");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await flushAsync();

    expect(screen.getByDisplayValue("Open Note")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("Locked Note")).not.toBeInTheDocument();
    expect(useToasts.getState().toasts).toHaveLength(0);
  });

  it("locks an item through set_item_lock and retries with lock_required", async () => {
    const user = userEvent.setup();
    const note = makeNote();
    const calls: Array<Record<string, unknown>> = [];
    respond({
      get_all_notes_metadata: () => [note],
      get_latest_note_id: () => note.id,
      get_note: () => makeNoteContent(note),
      set_item_lock: (args) => {
        const a = args as Record<string, unknown>;
        calls.push(a);
        if (!a.credential) {
          return Promise.reject(lockRequired(makeChallenge({ reason: "Lock item" })));
        }
        return null;
      },
      get_version: () => "0.4.0",
    });

    render(
      <>
        <Home />
        <LockPromptModal />
      </>,
    );

    expect(await screen.findByDisplayValue("Latest Note")).toBeInTheDocument();
    await user.click(screen.getByTitle("Lock"));

    const input = await screen.findByLabelText("PIN");
    expect(screen.getByText("Lock item")).toBeInTheDocument();
    await user.type(input, "1234{Enter}");

    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[0]).toEqual({ id: note.id, new_locked: true });
    expect(calls[1]).toEqual({
      id: note.id,
      new_locked: true,
      credential: "1234",
      credential_mode: "fallback",
    });
    expect(await screen.findByTitle("Unlock")).toBeInTheDocument();
    expect(useToasts.getState().toasts).toHaveLength(0);
  });

  it("keeps the item unlocked when cancelling the lock prompt", async () => {
    const user = userEvent.setup();
    const note = makeNote();
    const calls: unknown[] = [];
    respond({
      get_all_notes_metadata: () => [note],
      get_latest_note_id: () => note.id,
      get_note: () => makeNoteContent(note),
      set_item_lock: (args) => {
        calls.push(args);
        return Promise.reject(lockRequired(makeChallenge({ reason: "Lock item" })));
      },
      get_version: () => "0.4.0",
    });

    render(
      <>
        <Home />
        <LockPromptModal />
      </>,
    );

    expect(await screen.findByDisplayValue("Latest Note")).toBeInTheDocument();
    await user.click(screen.getByTitle("Lock"));
    await screen.findByText("Lock item");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await flushAsync();

    expect(calls).toHaveLength(1);
    expect(screen.getByTitle("Lock")).toBeInTheDocument();
    expect(useToasts.getState().toasts).toHaveLength(0);
  });
});
