import { handleCommandError } from "../lib/errors";
import { getNoteLockAware, setItemLock } from "../lib/lockAuth";
import { isLockedByAncestorFolder } from "../lib/noteLock";
import { useCallback, useEffect, useRef, useState } from "react";
import { useGeneral } from "../store/general";
import { useModals } from "../store/modals";
import { useToasts } from "../store/toasts";
import { invoke } from "@tauri-apps/api/core";
import { trace } from "@tauri-apps/plugin-log";
import { listen } from "@tauri-apps/api/event";
import { Note, NoteContent } from "../types";
import Sidebar from "./sidebar/Sidebar";
import NoteHeader from "./note/NoteHeader";
import FolderView from "./note/FolderView";
import NoteEditor from "./note/NoteEditor";
import Icon from "./icons/Icon";
import { TreeCallbacks } from "./sidebar/NoteTree";

export default function Home() {
  const { workspace, notes, setNotes } = useGeneral();
  const { setShowDeleteNoteConfirm } = useModals();
  const [currentNote, setCurrentNote] = useState<NoteContent | null>(null);
  const currentNoteRef = useRef<NoteContent | null>(null);
  currentNoteRef.current = currentNote;
  const noteRequestRef = useRef(0);
  const localEditRef = useRef(0);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showDeleted, setShowDeleted] = useState(false);

  /** Fetches the full decrypted content of a note and sets it as the current note. */
  const get_note = useCallback(async (id: string) => {
    const request = ++noteRequestRef.current;
    const editVersion = localEditRef.current;
    const result = await getNoteLockAware(id);
    if (request !== noteRequestRef.current) return;
    if (result.status === "cancelled") return;
    if (result.status === "error") {
      handleCommandError(result.error);
      return;
    }
    const note = result.value;
    const active = currentNoteRef.current;
    // Keep local edits made while the fetch was in flight.
    if (active && active.id === id && localEditRef.current !== editVersion) return;
    setCurrentNote(note);
    trace("note received: " + note.id);
  }, []);

  const clearCurrentNote = useCallback(() => {
    noteRequestRef.current += 1;
    currentNoteRef.current = null;
    setCurrentNote(null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    listen<Note[]>("new_note_metadata", (event) => {
      const received = event.payload;
      setNotes(received);
      const active = currentNoteRef.current;
      if (!active) return;
      const updated = received.find((n) => n.id === active.id);
      if (updated && updated.updated_at !== active.updated_at) {
        void get_note(updated.id);
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [get_note, setNotes]);

  useEffect(() => {
    if (!workspace) return;
    void get_notes_metadata().then(() => get_latest_note());
  }, [workspace]);

  // Clear currentNote if it was removed or its deleted status no longer matches the current tab
  useEffect(() => {
    if (!currentNote) return;
    const inList = notes.find((n) => n.id === currentNote.id);
    if (!inList || inList.deleted !== showDeleted) clearCurrentNote();
  }, [notes, currentNote, showDeleted, clearCurrentNote]);

  /** Fetches all note metadata for the active workspace and updates the store. */
  function get_notes_metadata(): Promise<Note[]> {
    if (!workspace) return Promise.resolve([] as Note[]);
    trace("getting notes metadata from: " + workspace.id + " - " + workspace.workspace_name);
    return invoke("get_all_notes_metadata", { id_workspace: workspace.id })
      .then((fetched) => {
        const list = fetched as Note[];
        setNotes(list);
        return list;
      })
      .catch((error) => {
        handleCommandError(error);
        return [] as Note[];
      });
  }

  /** Opens the last note the user had open when a workspace loads. */
  function get_latest_note() {
    if (currentNoteRef.current) return;
    invoke("get_latest_note_id")
      .then((id) => {
        if (id && noteRequestRef.current === 0 && !currentNoteRef.current) {
          void get_note(id as string);
        }
      })
      .catch(handleCommandError);
  }

  /** Creates a note or folder under `parent_id`, refreshes metadata, and immediately opens it. */
  async function create_item(parent_id: string | null, is_folder: boolean) {
    setSidebarOpen(false);
    try {
      const uuid = (await invoke(is_folder ? "create_folder" : "create_note", {
        title: is_folder ? "New Folder" : "New Note",
        parent_id,
      })) as string;
      await get_notes_metadata();
      await get_note(uuid);
    } catch (error) {
      handleCommandError(error);
    }
  }

  /** Toggles a folder's open/closed state in the sidebar. */
  async function toggle_folder(note: Note) {
    const result = await getNoteLockAware(note.id);
    if (result.status === "cancelled") return;
    if (result.status === "error") {
      handleCommandError(result.error);
      return;
    }
    const full = result.value;
    invoke("edit_note", { note: { ...full, folder_open: !note.folder_open } })
      .then(() => get_notes_metadata())
      .catch(handleCommandError);
  }

  /** Toggles a note or folder's pinned state from the sidebar; pinned items stay on top of their parent. */
  async function toggle_pin(note: Note) {
    const result = await getNoteLockAware(note.id);
    if (result.status === "cancelled") return;
    if (result.status === "error") {
      handleCommandError(result.error);
      return;
    }
    const full = result.value;
    try {
      await invoke("edit_note", { note: { ...full, pinned: !note.pinned } });
    } catch (error) {
      handleCommandError(error);
      return;
    }
    get_notes_metadata();
    // If the toggled note is currently open, sync its pinned state
    // so the NoteHeader updates immediately without a reload.
    const active = currentNoteRef.current;
    if (active && active.id === note.id) {
      const updated = { ...active, pinned: !note.pinned };
      localEditRef.current += 1;
      currentNoteRef.current = updated;
      setCurrentNote(updated);
    }
  }

  /** Toggles the pinned state of the currently open note. */
  async function toggle_pin_current() {
    const active = currentNoteRef.current;
    if (!active) return;
    const note: NoteContent = { ...active, pinned: !active.pinned };
    localEditRef.current += 1;
    currentNoteRef.current = note;
    setCurrentNote(note);
    await invoke("edit_note", { note }).catch(handleCommandError);
    get_notes_metadata();
  }

  /** Toggles the biometric lock of the currently open note or folder. */
  async function toggle_lock_current() {
    const active = currentNoteRef.current;
    if (!active) return;
    if (isLockedByAncestorFolder(active, notes)) {
      useToasts.getState().addToast({
        kind: "invalid_input",
        message: "Unlock the parent folder to change this lock",
      });
      return;
    }
    const locked = !active.locked;
    const result = await setItemLock(active.id, locked);
    if (result.status === "cancelled") return;
    if (result.status === "error") {
      handleCommandError(result.error);
      return;
    }
    const metadata = await get_notes_metadata();
    const meta = metadata.find((n) => n.id === active.id);
    const current = currentNoteRef.current;
    if (current && current.id === active.id) {
      const note: NoteContent = {
        ...current,
        locked,
        ...(meta ? { updated_at: meta.updated_at } : {}),
      };
      localEditRef.current += 1;
      currentNoteRef.current = note;
      setCurrentNote(note);
    }
  }

  /** Saves updated note content; skips the call if content hasn't changed. */
  async function edit_note(content: string) {
    const active = currentNoteRef.current;
    if (!active || active.content === content) return;
    const note: NoteContent = { ...active, content };
    localEditRef.current += 1;
    currentNoteRef.current = note;
    setCurrentNote(note);
    invoke("edit_note", { note }).catch(handleCommandError);
  }

  /** Updates the note title and refreshes the sidebar metadata. */
  async function edit_note_title(title: string) {
    const active = currentNoteRef.current;
    if (!active) return;
    const note: NoteContent = { ...active, title };
    localEditRef.current += 1;
    currentNoteRef.current = note;
    setCurrentNote(note);
    await invoke("edit_note", { note }).catch(handleCommandError);
    get_notes_metadata();
  }

  /** Restores a soft-deleted note and clears the current selection. */
  async function restore_note(id: string) {
    await invoke("restore_note", { id }).catch(handleCommandError);
    clearCurrentNote();
    get_notes_metadata();
  }

  /** Moves a note or folder to a new parent (drag-and-drop handler). */
  async function move_item(id: string, newParentId: string | null) {
    const result = await getNoteLockAware(id);
    if (result.status === "cancelled") return;
    if (result.status === "error") {
      handleCommandError(result.error);
      return;
    }
    const full = result.value;
    invoke("edit_note", { note: { ...full, parent_id: newParentId } })
      .then(() => get_notes_metadata())
      .catch(handleCommandError);
  }

  const callbacks: TreeCallbacks = {
    onSelectNote: get_note,
    onToggleFolder: toggle_folder,
    onTogglePin: toggle_pin,
    onCreate: create_item,
    onDelete: (id) => setShowDeleteNoteConfirm(true, id),
    onRestore: restore_note,
    onCloseSidebar: () => setSidebarOpen(false),
  };

  const deletedCount = notes.filter((n) => n.deleted && !n.is_folder).length;

  return (
    <div className="flex h-dvh bg-slate-900 overflow-hidden overscroll-none">
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <Sidebar
        notes={notes}
        currentNoteId={currentNote?.id ?? null}
        sidebarOpen={sidebarOpen}
        showDeleted={showDeleted}
        deletedCount={deletedCount}
        onClose={() => setSidebarOpen(false)}
        onToggleDeleted={setShowDeleted}
        onMoveItem={move_item}
        onCreate={create_item}
        callbacks={callbacks}
      />

      <div className="flex-1 flex flex-col bg-slate-900 min-w-0">
        {currentNote ? (
          <>
            <NoteHeader
              note={currentNote}
              inheritedLocked={isLockedByAncestorFolder(currentNote, notes)}
              onOpenSidebar={() => setSidebarOpen(true)}
              onEditTitle={edit_note_title}
              onTogglePin={toggle_pin_current}
              onToggleLock={toggle_lock_current}
              onDelete={() => setShowDeleteNoteConfirm(true, currentNote.id)}
              onRestore={() => restore_note(currentNote.id)}
            />
            <div className="flex-1 flex flex-col overflow-hidden">
              {currentNote.is_folder ? (
                <FolderView
                  folderId={currentNote.id}
                  notes={notes}
                  onSelect={get_note}
                  onCreate={create_item}
                />
              ) : (
                <NoteEditor
                  key={currentNote.id}
                  noteId={currentNote.id}
                  content={currentNote.content}
                  onChange={edit_note}
                  disabled={currentNote.deleted}
                />
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col">
            <div className="lg:hidden border-b border-slate-700 p-3">
              <button
                onClick={() => setSidebarOpen(true)}
                className="p-2 text-slate-400 hover:text-white transition-colors"
                title="Menu"
              >
                <Icon name="menu" className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 flex items-center justify-center text-slate-500 p-4 select-none">
              <div className="text-center opacity-40">
                <Icon name="document" className="w-12 h-12 md:w-16 md:h-16 mx-auto mb-4" strokeWidth={1.5} />
                <p className="text-base md:text-lg font-medium">Select a note to view</p>
                <p className="text-xs md:text-sm mt-1">Or create a new one to get started</p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
