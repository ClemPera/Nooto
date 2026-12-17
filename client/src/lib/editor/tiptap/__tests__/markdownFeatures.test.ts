import { describe, it, expect } from "vitest";
import { Editor } from "@tiptap/core";
import { editorExtensions } from "../extensions";

function makeEditor(content: string) {
  return new Editor({ extensions: editorExtensions, contentType: "markdown", content });
}

describe("task list markdown", () => {
  it("renders task items with the data-type attribute used by the layout", () => {
    const editor = makeEditor("- [ ] todo\n- [x] done");

    const items = editor.view.dom.querySelectorAll<HTMLElement>('li[data-type="taskItem"]');
    expect(items).toHaveLength(2);
    expect(items[0].dataset.checked).toBe("false");
    expect(items[1].dataset.checked).toBe("true");

    editor.destroy();
  });

  it("keeps task lists separated by blank lines intact", () => {
    const editor = makeEditor("- [ ] first\n\n- [x] second\n\ntext");

    expect(editor.state.doc.textContent).toContain("first");
    expect(editor.state.doc.textContent).toContain("second");
    expect(editor.state.doc.textContent).toContain("text");
    expect(editor.getMarkdown()).toContain("- [ ] first");
    expect(editor.getMarkdown()).toContain("- [x] second");

    editor.destroy();
  });
});

describe("code blocks", () => {
  it("parses the language fence, highlights tokens, and round-trips the language", () => {
    const editor = makeEditor("```rust\nfn main() {}\n```");

    expect(editor.getAttributes("codeBlock").language).toBe("rust");
    expect(editor.view.dom.querySelector("pre code")?.className).toContain("language-rust");
    expect(editor.view.dom.querySelector(".hljs-keyword")?.textContent).toBe("fn");
    expect(editor.getMarkdown()).toContain("```rust");

    editor.destroy();
  });

  it("updates the language attribute and serializes it", () => {
    const editor = makeEditor("```\nplain text\n```");

    editor.commands.setNodeSelection(0);
    editor.commands.updateAttributes("codeBlock", { language: "python" });

    expect(editor.getAttributes("codeBlock").language).toBe("python");
    expect(editor.getMarkdown()).toContain("```python");

    editor.destroy();
  });
});

describe("table editing", () => {
  it("inserts a GFM table that can gain a column", () => {
    const editor = new Editor({ extensions: editorExtensions, content: "" });

    editor.commands.insertTable({ rows: 3, cols: 2, withHeaderRow: true });
    const before = editor.getMarkdown();
    expect(before).toContain("| --- |");
    expect(editor.state.doc.child(0).child(0).childCount).toBe(2);

    editor.commands.addColumnAfter();
    expect(editor.state.doc.child(0).child(0).childCount).toBe(3);
    expect(editor.getMarkdown()).toContain("| --- | --- | --- |");

    editor.destroy();
  });

  it("deletes a table and leaves a usable document", () => {
    const editor = new Editor({ extensions: editorExtensions, content: "" });

    editor.commands.insertTable({ rows: 2, cols: 2, withHeaderRow: true });
    expect(editor.state.doc.child(0).type.name).toBe("table");

    editor.commands.deleteTable();
    expect(editor.getMarkdown()).not.toContain("|");

    editor.destroy();
  });

  it("inserts a nested table and round-trips it through markdown", () => {
    const editor = new Editor({ extensions: editorExtensions, content: "" });

    editor.commands.insertTable({ rows: 2, cols: 2, withHeaderRow: true });
    editor.commands.setTextSelection(4);
    expect(editor.commands.insertTable({ rows: 2, cols: 2, withHeaderRow: true })).toBe(true);
    editor.commands.insertContent("inner");

    expect(editor.view.dom.querySelectorAll("table")).toHaveLength(2);
    const markdown = editor.getMarkdown();
    expect(markdown).toContain("<table");

    const reloaded = new Editor({
      extensions: editorExtensions,
      contentType: "markdown",
      content: markdown,
    });
    expect(reloaded.view.dom.querySelectorAll("table")).toHaveLength(2);
    expect(reloaded.state.doc.textContent).toContain("inner");

    editor.destroy();
    reloaded.destroy();
  });
});
