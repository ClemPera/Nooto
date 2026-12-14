import { Extension, type Editor } from "@tiptap/core";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { Node } from "@tiptap/pm/model";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    moveListItem: {
      moveListItemUp: () => ReturnType;
      moveListItemDown: () => ReturnType;
    };
  }
}

type Dispatch = ((tr: Transaction) => void) | undefined;

function listItemDepth(state: EditorState): number {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const name = $from.node(depth).type.name;
    if (name === "listItem" || name === "taskItem") return depth;
  }
  return -1;
}

export function canMoveListItem(editor: Editor, direction: -1 | 1): boolean {
  const depth = listItemDepth(editor.state);
  if (depth < 0) return false;
  const parent = editor.state.selection.$from.node(depth - 1);
  const index = editor.state.selection.$from.index(depth - 1);
  const target = index + direction;
  return target >= 0 && target < parent.childCount;
}

function move(state: EditorState, dispatch: Dispatch, direction: -1 | 1): boolean {
  const depth = listItemDepth(state);
  if (depth < 0) return false;

  const { $from, from, to } = state.selection;
  const parent: Node = $from.node(depth - 1);
  const index = $from.index(depth - 1);
  const target = index + direction;
  if (target < 0 || target >= parent.childCount) return false;
  if (!dispatch) return true;

  const current = parent.child(index);
  const currentPos = $from.before(depth);
  const tr = state.tr;
  let newStart: number;

  if (direction === -1) {
    const previous = parent.child(index - 1);
    const previousPos = currentPos - previous.nodeSize;
    tr.delete(currentPos, currentPos + current.nodeSize);
    tr.insert(previousPos, current);
    newStart = previousPos;
  } else {
    const next = parent.child(index + 1);
    tr.delete(currentPos, currentPos + current.nodeSize);
    tr.insert(currentPos + next.nodeSize, current);
    newStart = currentPos + next.nodeSize;
  }

  // Keep the selection on the moved item at the same offset.
  const min = newStart + 1;
  const max = newStart + current.nodeSize - 1;
  const clamp = (pos: number) => Math.max(min, Math.min(max, pos));
  tr.setSelection(
    TextSelection.create(
      tr.doc,
      clamp(newStart + (from - currentPos)),
      clamp(newStart + (to - currentPos))
    )
  );

  dispatch(tr.scrollIntoView());
  return true;
}

export const MoveListItem = Extension.create({
  name: "moveListItem",

  addCommands() {
    return {
      moveListItemUp:
        () =>
        ({ state, dispatch }) =>
          move(state, dispatch, -1),
      moveListItemDown:
        () =>
        ({ state, dispatch }) =>
          move(state, dispatch, 1),
    };
  },

  addKeyboardShortcuts() {
    return {
      "Alt-ArrowUp": () => this.editor.commands.moveListItemUp(),
      "Alt-ArrowDown": () => this.editor.commands.moveListItemDown(),
    };
  },
});
