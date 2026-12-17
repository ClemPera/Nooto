import { useEditor, EditorContent, type Editor } from "@tiptap/react";
import { useEffect, useRef, useState } from "react";
import { editorExtensions } from "../../lib/editor/tiptap/extensions";
import { createClipboardTextSerializer } from "../../lib/editor/tiptap/markdownClipboard";
import { hasMarkdownTable } from "../../lib/markdown/hasMarkdownTable";
import EditorToolbar from "./EditorToolbar";
import EditorSearchBar from "./EditorSearchBar";
import TableScrollbar from "./TableScrollbar";
import "./NoteEditor.css";

type Props = {
  noteId: string;
  content: string;
  onChange: (content: string) => void;
  disabled: boolean;
};

const SAVE_DEBOUNCE_MS = 400;

export default function NoteEditor({ noteId, content, onChange, disabled }: Props) {
  const editorRef = useRef<Editor | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isSwitchingRef = useRef(false);
  const isMountedRef = useRef(false);
  const lastContentRef = useRef(content);
  const dirtyRef = useRef(false);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const [searchOpen, setSearchOpen] = useState(false);

  const editor = useEditor(
    {
      extensions: editorExtensions,
      content,
      contentType: "markdown",
      editable: !disabled,
      editorProps: {
        handlePaste: (_view, event) => {
          const clipboardData = event.clipboardData;
          if (!clipboardData) return false;
          const html = clipboardData.getData("text/html");
          const text = clipboardData.getData("text/plain");
          if (!text) return false;
          // Some apps wrap plain text in trivial HTML; keep the markdown when it
          // carries a table that the HTML does not.
          if (html && (/<table[\s>]/i.test(html) || !hasMarkdownTable(text))) return false;
          editorRef.current?.commands.insertContent(text, { contentType: "markdown" });
          return true;
        },
        clipboardTextSerializer: (slice) => {
          const current = editorRef.current;
          if (!current) return "";
          return createClipboardTextSerializer(current)(slice);
        },
      },
      onUpdate: ({ editor, transaction }) => {
        if (isSwitchingRef.current || !transaction.docChanged) return;
        dirtyRef.current = true;

        if (debounceRef.current) clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(() => {
          debounceRef.current = null;
          const markdown = editor.getMarkdown();
          dirtyRef.current = false;
          if (markdown === lastContentRef.current) return;
          lastContentRef.current = markdown;
          onChangeRef.current(markdown);
        }, SAVE_DEBOUNCE_MS);
      },
    },
    []
  );

  // Keep a ref so paste/clipboard handlers always hit the live instance.
  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  // Reset content when switching notes, skip on initial mount.
  useEffect(() => {
    if (!isMountedRef.current) {
      isMountedRef.current = true;
      return;
    }
    if (!editor || editor.isDestroyed) return;
    isSwitchingRef.current = true;
    lastContentRef.current = content;
    dirtyRef.current = false;
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    editor.commands.setContent(content, { emitUpdate: false, contentType: "markdown" });
    Promise.resolve().then(() => {
      isSwitchingRef.current = false;
    });
    // noteId is the trigger; content is read at switch time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId]);

  // Apply content updates from the server (live sync from another device).
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (content === lastContentRef.current) return;
    // Never clobber unsaved local edits.
    if (dirtyRef.current) return;

    const selection = editor.state.selection;
    const wasFocused = editor.isFocused;
    isSwitchingRef.current = true;
    lastContentRef.current = content;
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    editor.commands.setContent(content, { emitUpdate: false, contentType: "markdown" });
    if (wasFocused && selection.empty) {
      const end = editor.state.doc.content.size;
      const pos = Math.min(selection.from, end);
      editor.commands.setTextSelection(pos);
    }
    Promise.resolve().then(() => {
      isSwitchingRef.current = false;
    });
  }, [content, editor]);

  // Sync disabled state.
  useEffect(() => {
    if (!editor) return;
    if (editor.isEditable === !disabled) return;
    editor.setEditable(!disabled);
  }, [disabled, editor]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  const isDisabled = disabled || !editor;

  return (
    <div
      className="flex flex-col h-full min-w-0"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
          e.preventDefault();
          if (!isDisabled) setSearchOpen(true);
        }
      }}
    >
      <EditorToolbar
        editor={editor}
        disabled={isDisabled}
        onOpenSearch={() => setSearchOpen(true)}
      />
      <EditorSearchBar
        editor={editor}
        open={searchOpen && !isDisabled}
        onClose={() => setSearchOpen(false)}
      />
      <EditorContent
        editor={editor}
        className="note-editor flex-1 overflow-y-auto overflow-x-hidden min-w-0 px-6 py-5"
      />
      <TableScrollbar editor={editor} />
    </div>
  );
}
