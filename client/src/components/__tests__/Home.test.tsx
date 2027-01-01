import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { invoke } from "@tauri-apps/api/core";
import Home from "../Home";
import { syncStatusEnum, useGeneral } from "../../store/general";
import { Note, NoteContent, Workspace } from "../../types";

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
