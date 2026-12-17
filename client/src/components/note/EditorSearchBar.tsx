import { useEffect, useRef, useState } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";

type Props = {
  editor: Editor | null;
  open: boolean;
  onClose: () => void;
};

export default function EditorSearchBar({ editor, open, onClose }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [term, setTerm] = useState("");

  const info = useEditorState({
    editor,
    selector: ({ editor }) => {
      if (!editor) return null;
      const storage = editor.storage.findAndReplace;
      return {
        count: storage.results.length,
        current: storage.currentIndex,
      };
    },
  });

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [open]);

  // The editor keeps DOM focus in the search input, so ProseMirror refuses to
  // scroll on its own; scroll the highlighted match into view instead.
  useEffect(() => {
    if (!open || !editor) return;
    const frame = requestAnimationFrame(() => {
      const match = editor.view.dom.querySelector<HTMLElement>(
        ".find-and-replace-result-current",
      );
      const scroller = match?.closest<HTMLElement>(".note-editor");
      if (!match || !scroller) return;
      const rect = match.getBoundingClientRect();
      const box = scroller.getBoundingClientRect();
      if (rect.top < box.top || rect.bottom > box.bottom) {
        scroller.scrollTop += rect.top - box.top - box.height / 2;
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [editor, open, info?.current]);

  if (!open) return null;

  const count = info?.count ?? 0;
  const current = info?.current ?? null;

  const close = () => {
    editor?.commands.clearSearch();
    setTerm("");
    onClose();
    editor?.commands.focus();
  };

  return (
    <div className="flex items-center gap-1 px-3 py-1.5 border-b border-slate-700 bg-slate-800/60 shrink-0">
      <Search className="w-4 h-4 text-slate-500 shrink-0" strokeWidth={2} />
      <input
        ref={inputRef}
        value={term}
        onChange={(e) => {
          setTerm(e.target.value);
          editor?.commands.setSearchTerm(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            close();
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (e.shiftKey) editor?.commands.goToPreviousResult();
            else editor?.commands.goToNextResult();
          }
        }}
        placeholder="Find in note"
        className="flex-1 min-w-0 bg-slate-900/70 border border-slate-700 rounded px-2 py-1 text-xs text-slate-200 placeholder:text-slate-500 outline-none focus:border-slate-500"
        aria-label="Find in note"
      />
      <span className="text-xs text-slate-500 tabular-nums px-1 shrink-0">
        {term.length === 0 ? "" : `${current === null ? 0 : current + 1}/${count}`}
      </span>
      <button
        onPointerDown={(e) => {
          e.preventDefault();
          editor?.commands.goToPreviousResult();
        }}
        title="Previous match (Shift+Enter)"
        aria-label="Previous match"
        className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-700 disabled:opacity-30"
        disabled={count === 0}
      >
        <ChevronUp className="w-4 h-4" strokeWidth={2} />
      </button>
      <button
        onPointerDown={(e) => {
          e.preventDefault();
          editor?.commands.goToNextResult();
        }}
        title="Next match (Enter)"
        aria-label="Next match"
        className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-700 disabled:opacity-30"
        disabled={count === 0}
      >
        <ChevronDown className="w-4 h-4" strokeWidth={2} />
      </button>
      <button
        onPointerDown={(e) => {
          e.preventDefault();
          close();
        }}
        title="Close search (Esc)"
        aria-label="Close search"
        className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-700"
      >
        <X className="w-4 h-4" strokeWidth={2} />
      </button>
    </div>
  );
}
