import { describe, it, expect } from "vitest";
import { Editor, getSchema, type JSONContent } from "@tiptap/core";
import { joinAdjacentLists } from "../joinLists";
import { editorExtensions } from "../extensions";

const schema = getSchema(editorExtensions);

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

describe("joinAdjacentLists", () => {
  it("merges two adjacent bullet lists", () => {
    const input = schema.nodeFromJSON(doc(bulletList("one"), bulletList("two")));

    const joined = joinAdjacentLists(input);

    expect(joined).not.toBeNull();
    expect(joined!.childCount).toBe(1);
    expect(joined!.child(0).type.name).toBe("bulletList");
    expect(joined!.child(0).childCount).toBe(2);
    expect(joined!.textContent).toBe("onetwo");
  });

  it("merges adjacent ordered lists", () => {
    const input = schema.nodeFromJSON(doc(orderedList("one"), orderedList("two")));

    const joined = joinAdjacentLists(input);

    expect(joined).not.toBeNull();
    expect(joined!.childCount).toBe(1);
    expect(joined!.child(0).type.name).toBe("orderedList");
    expect(joined!.child(0).childCount).toBe(2);
  });

  it("merges adjacent lists nested in a blockquote", () => {
    const input = schema.nodeFromJSON(
      doc({ type: "blockquote", content: [bulletList("one"), bulletList("two")] }),
    );

    const joined = joinAdjacentLists(input);

    expect(joined).not.toBeNull();
    const blockquote = joined!.child(0);
    expect(blockquote.childCount).toBe(1);
    expect(blockquote.child(0).type.name).toBe("bulletList");
    expect(blockquote.child(0).childCount).toBe(2);
  });

  it("returns null when lists are different types or separated", () => {
    const input = schema.nodeFromJSON(
      doc(bulletList("one"), { type: "paragraph" }, orderedList("two")),
    );

    expect(joinAdjacentLists(input)).toBeNull();
  });

  it("returns null when there is nothing to join", () => {
    const input = schema.nodeFromJSON(doc(bulletList("one", "two")));

    expect(joinAdjacentLists(input)).toBeNull();
  });
});

describe("JoinLists editor integration", () => {
  it("joins adjacency produced by a doc-changing transaction", () => {
    const editor = new Editor({
      extensions: editorExtensions,
      content: doc(bulletList("one"), bulletList("two")),
    });

    editor.view.dispatch(editor.state.tr.insertText("!", 3));

    const lists: { type: string; childCount: number }[] = [];
    editor.state.doc.forEach((child) => {
      if (child.type.name === "bulletList") lists.push({ type: child.type.name, childCount: child.childCount });
    });

    expect(lists).toEqual([{ type: "bulletList", childCount: 2 }]);
    expect(editor.state.doc.textContent).toContain("!one");
    expect(editor.state.doc.textContent).toContain("two");

    editor.destroy();
  });
});
