import { describe, it, expect } from "vitest";
import { Editor } from "@tiptap/core";
import { Slice } from "@tiptap/pm/model";
import { createClipboardTextSerializer } from "../markdownClipboard";
import { editorExtensions } from "../extensions";

describe("createClipboardTextSerializer", () => {
  it("serializes the copied slice to markdown", () => {
    const editor = new Editor({
      extensions: editorExtensions,
      contentType: "markdown",
      content: "## Title\n\nfirst **bold** line\n\nsecond paragraph",
    });

    const slice = new Slice(editor.state.doc.content, 0, 0);
    const text = createClipboardTextSerializer(editor)(slice);

    expect(text).toContain("## Title");
    expect(text).toContain("**bold**");
    expect(text).toContain("second paragraph");
    expect(text).toContain("\n\n");
    expect(text).toBe(text.trim());

    editor.destroy();
  });
});
