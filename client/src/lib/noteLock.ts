import { Note } from "../types";

type LockNode = Pick<Note, "id" | "parent_id" | "is_folder" | "locked">;
type LockRef = Pick<Note, "id" | "parent_id">;

/** True when any ancestor folder of `note` is locked. */
export function isLockedByAncestorFolder(note: LockRef, notes: LockNode[]): boolean {
  const byId = new Map(notes.map((n) => [n.id, n]));
  const visited = new Set<string>([note.id]);
  let parentId = note.parent_id;
  while (parentId && !visited.has(parentId)) {
    const parent = byId.get(parentId);
    if (!parent) return false;
    if (parent.is_folder && parent.locked) return true;
    visited.add(parentId);
    parentId = parent.parent_id;
  }
  return false;
}

/** True when the note is locked itself or inherits a lock from an ancestor folder. */
export function isEffectivelyLocked(note: LockNode, notes: LockNode[]): boolean {
  return note.locked || isLockedByAncestorFolder(note, notes);
}

/** Computes the ids of all notes and folders that are locked directly or by inheritance. */
export function getEffectivelyLockedIds(notes: LockNode[]): Set<string> {
  const locked = new Set<string>();
  for (const note of notes) {
    if (isEffectivelyLocked(note, notes)) locked.add(note.id);
  }
  return locked;
}
