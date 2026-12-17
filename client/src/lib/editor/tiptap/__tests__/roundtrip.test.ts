import { describe, it, expect } from "vitest";
import { Editor } from "@tiptap/core";
import { markdownCorpus } from "../../../markdown/__tests__/corpus";
import { editorExtensions } from "../extensions";

function roundtrip(markdown: string): string {
  const editor = new Editor({
    extensions: editorExtensions,
    content: markdown,
    contentType: "markdown",
  });
  const out = editor.getMarkdown();
  editor.destroy();
  return out;
}

describe("markdown roundtrip", () => {
  for (const entry of markdownCorpus) {
    it(entry.name, () => {
      const first = roundtrip(entry.markdown);

      for (const expected of entry.expect) {
        expect(first).toContain(expected);
      }

      expect(roundtrip(first)).toBe(first);
    });
  }
});
