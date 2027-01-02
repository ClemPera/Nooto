import { describe, it, expect } from "vitest";
import { getEffectivelyLockedIds, isEffectivelyLocked, isLockedByAncestorFolder } from "../noteLock";
import { Note } from "../../types";

function makeNote(overrides: Partial<Note> = {}): Note {
  return {
    id: "n1",
    title: "Note",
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

describe("isLockedByAncestorFolder", () => {
  it("returns true when the direct parent folder is locked", () => {
    const folder = makeNote({ id: "f1", is_folder: true, locked: true });
    const note = makeNote({ id: "n1", parent_id: "f1" });
    expect(isLockedByAncestorFolder(note, [folder, note])).toBe(true);
  });

  it("returns true for a nested ancestor folder lock", () => {
    const root = makeNote({ id: "f1", is_folder: true, locked: true });
    const nested = makeNote({ id: "f2", parent_id: "f1", is_folder: true });
    const note = makeNote({ id: "n1", parent_id: "f2" });
    expect(isLockedByAncestorFolder(note, [root, nested, note])).toBe(true);
  });

  it("returns true when an ancestor folder is locked even if the direct parent is unlocked", () => {
    const root = makeNote({ id: "f1", is_folder: true, locked: true });
    const child = makeNote({ id: "f2", parent_id: "f1", is_folder: true, locked: false });
    const note = makeNote({ id: "n1", parent_id: "f2" });
    expect(isLockedByAncestorFolder(note, [root, child, note])).toBe(true);
  });

  it("ignores locked notes that are not folders", () => {
    const parent = makeNote({ id: "n0", locked: true });
    const note = makeNote({ id: "n1", parent_id: "n0" });
    expect(isLockedByAncestorFolder(note, [parent, note])).toBe(false);
  });

  it("returns false when the ancestor folder is unlocked", () => {
    const folder = makeNote({ id: "f1", is_folder: true, locked: false });
    const note = makeNote({ id: "n1", parent_id: "f1" });
    expect(isLockedByAncestorFolder(note, [folder, note])).toBe(false);
  });

  it("returns false when the note has no parent", () => {
    const note = makeNote({ id: "n1", parent_id: null });
    expect(isLockedByAncestorFolder(note, [note])).toBe(false);
  });

  it("returns false when the parent is missing from the notes list", () => {
    const note = makeNote({ id: "n1", parent_id: "missing" });
    expect(isLockedByAncestorFolder(note, [note])).toBe(false);
  });

  it("does not loop on a cycle in parent links", () => {
    const a = makeNote({ id: "a", parent_id: "b", is_folder: true });
    const b = makeNote({ id: "b", parent_id: "a", is_folder: true });
    const note = makeNote({ id: "n1", parent_id: "a" });
    expect(isLockedByAncestorFolder(note, [a, b, note])).toBe(false);

    const lockedB = makeNote({ id: "b", parent_id: "a", is_folder: true, locked: true });
    expect(isLockedByAncestorFolder(note, [a, lockedB, note])).toBe(true);
  });
});

describe("isEffectivelyLocked", () => {
  it("returns true for a directly locked note", () => {
    const note = makeNote({ id: "n1", locked: true });
    expect(isEffectivelyLocked(note, [note])).toBe(true);
  });

  it("returns true for a directly locked folder", () => {
    const folder = makeNote({ id: "f1", is_folder: true, locked: true });
    expect(isEffectivelyLocked(folder, [folder])).toBe(true);
  });

  it("returns true for a note inheriting a folder lock", () => {
    const folder = makeNote({ id: "f1", is_folder: true, locked: true });
    const note = makeNote({ id: "n1", parent_id: "f1" });
    expect(isEffectivelyLocked(note, [folder, note])).toBe(true);
  });

  it("returns false for unlocked notes without locked ancestors", () => {
    const folder = makeNote({ id: "f1", is_folder: true, locked: false });
    const note = makeNote({ id: "n1", parent_id: "f1" });
    expect(isEffectivelyLocked(note, [folder, note])).toBe(false);
  });
});

describe("getEffectivelyLockedIds", () => {
  it("includes directly locked items and descendants of locked folders", () => {
    const folder = makeNote({ id: "f1", is_folder: true, locked: true });
    const nested = makeNote({ id: "f2", parent_id: "f1", is_folder: true });
    const child = makeNote({ id: "n1", parent_id: "f2" });
    const direct = makeNote({ id: "n2", locked: true });
    const free = makeNote({ id: "n3" });
    const ids = getEffectivelyLockedIds([folder, nested, child, direct, free]);
    expect(Array.from(ids).sort()).toEqual(["f1", "f2", "n1", "n2"]);
  });
});
