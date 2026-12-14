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

type Processed = { node: Node; changed: boolean };

function processNode(node: Node): Processed {
  if (node.isTextblock || node.isLeaf || node.childCount === 0) {
    return { node, changed: false };
  }

  let changed = false;
  const children: Node[] = [];

  node.forEach((child) => {
    const result = processNode(child);
    if (result.changed) changed = true;
    children.push(result.node);
  });

  const merged: Node[] = [];
  for (const child of children) {
    const previous = merged[merged.length - 1];
    if (previous && isSameList(previous, child)) {
      merged[merged.length - 1] = previous.type.create(
        previous.attrs,
        previous.content.append(child.content),
        previous.marks,
      );
      changed = true;
    } else {
      merged.push(child);
    }
  }

  if (!changed) return { node, changed: false };
  return {
    node: node.type.create(node.attrs, Fragment.fromArray(merged), node.marks),
    changed: true,
  };
}

// Merges directly adjacent lists of the same type and attrs, recursing into block containers.
export function joinAdjacentLists(doc: Node): Node | null {
  const result = processNode(doc);
  return result.changed ? result.node : null;
}

export const JoinLists: Extension = Extension.create({
  name: "joinLists",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction: (transactions, _oldState, newState) => {
          if (!transactions.some((t) => t.docChanged)) return null;

          const joined = joinAdjacentLists(newState.doc);
          if (!joined) return null;

          const tr = newState.tr.replaceWith(0, newState.doc.content.size, joined.content);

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
