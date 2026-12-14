import { Extension } from "@tiptap/core";
import { Fragment, type Node } from "@tiptap/pm/model";
import { Plugin, Selection } from "@tiptap/pm/state";

const LIST_TYPES = new Set(["bulletList", "orderedList"]);

function isSameList(a: Node, b: Node): boolean {
  return (
    LIST_TYPES.has(a.type.name) &&
    a.type === b.type &&
    JSON.stringify(a.attrs) === JSON.stringify(b.attrs)
  );
}

type Merge = {
  insertAt: number;
  content: Fragment;
  deleteFrom: number;
  deleteTo: number;
};

type Child = { node: Node; pos: number };

// contentPos is the absolute position where the node's content starts.
function collectMerges(node: Node, contentPos: number, merges: Merge[]): void {
  const children: Child[] = [];
  node.forEach((child, offset) => {
    children.push({ node: child, pos: contentPos + offset });
  });

  let i = 0;
  while (i < children.length) {
    const first = children[i];
    if (!LIST_TYPES.has(first.node.type.name)) {
      collectMerges(first.node, first.pos + 1, merges);
      i += 1;
      continue;
    }

    let end = i + 1;
    let added = Fragment.empty;
    while (end < children.length && isSameList(first.node, children[end].node)) {
      added = added.append(children[end].node.content);
      end += 1;
    }

    if (end > i + 1) {
      merges.push({
        insertAt: first.pos + 1 + first.node.content.size,
        content: added,
        deleteFrom: children[i + 1].pos,
        deleteTo: children[end - 1].pos + children[end - 1].node.nodeSize,
      });
    }

    collectMerges(first.node, first.pos + 1, merges);
    i = end;
  }
}

// Merges directly adjacent lists of the same type and attrs, recursing into block containers.
export const JoinLists: Extension = Extension.create({
  name: "joinLists",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction: (transactions, _oldState, newState) => {
          if (!transactions.some((t) => t.docChanged)) return null;

          const merges: Merge[] = [];
          collectMerges(newState.doc, 0, merges);
          if (merges.length === 0) return null;

          const tr = newState.tr;
          // Apply back to front so earlier positions stay valid.
          for (let i = merges.length - 1; i >= 0; i -= 1) {
            const merge = merges[i];
            tr.delete(merge.deleteFrom, merge.deleteTo);
            tr.insert(merge.insertAt, merge.content);
          }

          // A merge can leave the caret on a block boundary; move it into the nearest textblock.
          if (!tr.selection.$from.parent.isTextblock) {
            const pos = Math.min(tr.selection.from, tr.doc.content.size);
            tr.setSelection(Selection.near(tr.doc.resolve(pos)));
          }

          return tr;
        },
      }),
    ];
  },
});
