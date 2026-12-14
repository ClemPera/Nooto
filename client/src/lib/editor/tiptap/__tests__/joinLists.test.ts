import { describe, it, expect } from "vitest";
import { Editor, type JSONContent } from "@tiptap/core";
import { editorExtensions } from "../extensions";

function listItem(text: string): JSONContent {
  return {
    type: "listItem",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

function bulletList(...items: string[]): JSONContent {
  return { type: "bulletList", content: items.map(listItem) };
}

function orderedList(...items: string[]): JSONContent {
  return { type: "orderedList", content: items.map(listItem) };
}

function doc(...content: JSONContent[]): JSONContent {
  return { type: "doc", content };
}

function makeEditor(content: JSONContent) {
  return new Editor({ extensions: editorExtensions, content });
}

function topLevelTypes(editor: Editor): string[] {
  const types: string[] = [];
  editor.state.doc.forEach((child) => types.push(child.type.name));
  return types;
}

describe("JoinLists", () => {
  it("merges two adjacent bullet lists without replacing the whole document", () => {
    const editor = makeEditor(doc(bulletList("one"), bulletList("two")));

    editor.commands.setTextSelection(3);
    editor.view.dispatch(editor.state.tr.insertText("!", 3));

    expect(topLevelTypes(editor)).toEqual(["bulletList", "paragraph"]);
    expect(editor.state.doc.child(0).childCount).toBe(2);
    expect(editor.state.selection.from).toBe(4);
    expect(editor.state.doc.textContent).toBe("!onetwo");

    editor.destroy();
  });

  it("keeps the caret inside the first list when a separator paragraph is deleted", () => {
    const editor = makeEditor(
      doc(
        bulletList("one", "two"),
        { type: "paragraph", content: [{ type: "text", text: "gap" }] },
        bulletList("three", "four"),
      ),
    );

    const gapStart = editor.state.doc.child(0).nodeSize;
    editor.commands.setTextSelection(3);
    editor.commands.deleteRange({ from: gapStart, to: gapStart + editor.state.doc.child(1).nodeSize });

    expect(topLevelTypes(editor)).toEqual(["bulletList", "paragraph"]);
    expect(editor.state.doc.child(0).childCount).toBe(4);
    expect(editor.state.selection.from).toBeLessThan(gapStart);
    expect(editor.state.doc.textContent).toBe("onetwothreefour");

    editor.destroy();
  });

  it("merges three adjacent bullet lists", () => {
    const editor = makeEditor(doc(bulletList("one"), bulletList("two"), bulletList("three")));

    editor.view.dispatch(editor.state.tr.insertText("!", 3));

    expect(topLevelTypes(editor)).toEqual(["bulletList", "paragraph"]);
    expect(editor.state.doc.child(0).childCount).toBe(3);
    expect(editor.state.doc.textContent).toBe("!onetwothree");

    editor.destroy();
  });

  it("merges adjacent ordered lists", () => {
    const editor = makeEditor(doc(orderedList("one"), orderedList("two")));

    editor.view.dispatch(editor.state.tr.insertText("!", 3));

    expect(topLevelTypes(editor)).toEqual(["orderedList", "paragraph"]);
    expect(editor.state.doc.child(0).childCount).toBe(2);

    editor.destroy();
  });

  it("merges adjacent lists nested in a blockquote", () => {
    const editor = makeEditor(
      doc({ type: "blockquote", content: [bulletList("one"), bulletList("two")] }),
    );

    editor.view.dispatch(editor.state.tr.insertText("!", 4));

    const blockquote = editor.state.doc.child(0);
    expect(blockquote.childCount).toBe(1);
    expect(blockquote.child(0).type.name).toBe("bulletList");
    expect(blockquote.child(0).childCount).toBe(2);

    editor.destroy();
  });

  it("does not merge lists of different types or separated by a paragraph", () => {
    const editor = makeEditor(
      doc(bulletList("one"), orderedList("two"), { type: "paragraph" }, bulletList("three")),
    );

    editor.view.dispatch(editor.state.tr.insertText("!", 3));

    expect(topLevelTypes(editor)).toEqual([
      "bulletList",
      "orderedList",
      "paragraph",
      "bulletList",
      "paragraph",
    ]);

    editor.destroy();
  });
});
