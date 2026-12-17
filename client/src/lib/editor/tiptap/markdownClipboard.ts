import type { Editor } from "@tiptap/core";
import type { Slice } from "@tiptap/pm/model";

export function createClipboardTextSerializer(editor: Editor): (slice: Slice) => string {
  return (slice) => {
    const markdown = editor.markdown!.serialize({
      type: "doc",
      content: slice.content.toJSON(),
    });
    return markdown.replace(/^\n+|\n+$/g, "");
  };
}
