import { useEditorState, type Editor } from "@tiptap/react";
import {
  ArrowDown,
  ArrowUp,
  Bold,
  Code,
  Columns3,
  Heading1,
  Heading2,
  Heading3,
  Indent,
  Italic,
  List,
  ListChecks,
  ListOrdered,
  Outdent,
  Quote,
  Redo2,
  Rows3,
  Search,
  SquareCode,
  Strikethrough,
  Table2,
  TableColumnsSplit,
  TableRowsSplit,
  Trash2,
  Underline,
  Undo2,
} from "lucide-react";
import { codeBlockLanguages } from "../../lib/editor/tiptap/extensions";

type Props = {
  editor: Editor | null;
  disabled: boolean;
  onOpenSearch: () => void;
};

type ToolbarButtonProps = {
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  title: string;
  children: React.ReactNode;
};

function ToolbarButton({ onClick, active, disabled, title, children }: ToolbarButtonProps) {
  return (
    <button
      onPointerDown={(e) => {
        if (disabled) return;
        e.preventDefault();
        onClick();
      }}
      disabled={disabled}
      title={title}
      aria-label={title}
      className={`p-1.5 rounded text-xs font-medium transition-colors select-none ${
        active
          ? "bg-slate-600 text-white"
          : "text-slate-400 hover:text-white hover:bg-slate-700"
      } disabled:opacity-30 disabled:cursor-not-allowed`}
    >
      {children}
    </button>
  );
}

function Divider() {
  return <div className="w-px h-4 bg-slate-700 mx-0.5 shrink-0" />;
}

const iconClass = "w-4 h-4 md:w-[18px] md:h-[18px]";

export default function EditorToolbar({ editor, disabled, onOpenSearch }: Props) {
  const state = useEditorState({
    editor,
    selector: ({ editor }) => {
      if (!editor) return null;
      const taskItem = editor.isActive("taskItem");
      const codeBlock = editor.isActive("codeBlock");
      return {
        bold: editor.isActive("bold"),
        italic: editor.isActive("italic"),
        strike: editor.isActive("strike"),
        underline: editor.isActive("underline"),
        code: editor.isActive("code"),
        h1: editor.isActive("heading", { level: 1 }),
        h2: editor.isActive("heading", { level: 2 }),
        h3: editor.isActive("heading", { level: 3 }),
        bulletList: editor.isActive("bulletList"),
        orderedList: editor.isActive("orderedList"),
        taskList: editor.isActive("taskList"),
        blockquote: editor.isActive("blockquote"),
        codeBlock,
        codeBlockLanguage: codeBlock
          ? String(editor.getAttributes("codeBlock").language ?? "")
          : "",
        tableActive: editor.isActive("table"),
        canAddRow: editor.can().addRowAfter(),
        canAddColumn: editor.can().addColumnAfter(),
        canDeleteRow: editor.can().deleteRow(),
        canDeleteColumn: editor.can().deleteColumn(),
        canDeleteTable: editor.can().deleteTable(),
        canUndo: editor.can().undo(),
        canRedo: editor.can().redo(),
        canLift: editor.can().liftListItem(taskItem ? "taskItem" : "listItem"),
        canSink: editor.can().sinkListItem(taskItem ? "taskItem" : "listItem"),
        taskItem,
        canMoveUp: editor.can().moveListItemUp(),
        canMoveDown: editor.can().moveListItemDown(),
      };
    },
  });

  const isDisabled = disabled || !editor;
  const s = state ?? {
    bold: false,
    italic: false,
    strike: false,
    underline: false,
    code: false,
    h1: false,
    h2: false,
    h3: false,
    bulletList: false,
    orderedList: false,
    taskList: false,
    blockquote: false,
    codeBlock: false,
    codeBlockLanguage: "",
    tableActive: false,
    canAddRow: false,
    canAddColumn: false,
    canDeleteRow: false,
    canDeleteColumn: false,
    canDeleteTable: false,
    canUndo: false,
    canRedo: false,
    canLift: false,
    canSink: false,
    taskItem: false,
    canMoveUp: false,
    canMoveDown: false,
  };

  const listItemType = s.taskItem ? "taskItem" : "listItem";

  return (
    <div className="flex items-center gap-0.5 px-3 py-1.5 border-b border-slate-700 flex-wrap shrink-0">
      <ToolbarButton
        onClick={() => editor?.chain().focus().toggleBold().run()}
        active={s.bold}
        disabled={isDisabled}
        title="Bold (Ctrl+B)"
      >
        <Bold className={iconClass} strokeWidth={2} />
      </ToolbarButton>
      <ToolbarButton
        onClick={() => editor?.chain().focus().toggleItalic().run()}
        active={s.italic}
        disabled={isDisabled}
        title="Italic (Ctrl+I)"
      >
        <Italic className={iconClass} strokeWidth={2} />
      </ToolbarButton>
      <ToolbarButton
        onClick={() => editor?.chain().focus().toggleStrike().run()}
        active={s.strike}
        disabled={isDisabled}
        title="Strikethrough"
      >
        <Strikethrough className={iconClass} strokeWidth={2} />
      </ToolbarButton>
      <ToolbarButton
        onClick={() => editor?.chain().focus().toggleUnderline().run()}
        active={s.underline}
        disabled={isDisabled}
        title="Underline (Ctrl+U)"
      >
        <Underline className={iconClass} strokeWidth={2} />
      </ToolbarButton>
      <ToolbarButton
        onClick={() => editor?.chain().focus().toggleCode().run()}
        active={s.code}
        disabled={isDisabled}
        title="Inline code"
      >
        <Code className={iconClass} strokeWidth={2} />
      </ToolbarButton>

      <Divider />

      <ToolbarButton
        onClick={() => editor?.chain().focus().toggleHeading({ level: 1 }).run()}
        active={s.h1}
        disabled={isDisabled}
        title="Heading 1"
      >
        <Heading1 className={iconClass} strokeWidth={2} />
      </ToolbarButton>
      <ToolbarButton
        onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}
        active={s.h2}
        disabled={isDisabled}
        title="Heading 2"
      >
        <Heading2 className={iconClass} strokeWidth={2} />
      </ToolbarButton>
      <ToolbarButton
        onClick={() => editor?.chain().focus().toggleHeading({ level: 3 }).run()}
        active={s.h3}
        disabled={isDisabled}
        title="Heading 3"
      >
        <Heading3 className={iconClass} strokeWidth={2} />
      </ToolbarButton>

      <Divider />

      <ToolbarButton
        onClick={() => editor?.chain().focus().toggleBulletList().run()}
        active={s.bulletList}
        disabled={isDisabled}
        title="Bullet list"
      >
        <List className={iconClass} strokeWidth={2} />
      </ToolbarButton>
      <ToolbarButton
        onClick={() => editor?.chain().focus().toggleOrderedList().run()}
        active={s.orderedList}
        disabled={isDisabled}
        title="Ordered list"
      >
        <ListOrdered className={iconClass} strokeWidth={2} />
      </ToolbarButton>
      <ToolbarButton
        onClick={() => editor?.chain().focus().toggleTaskList().run()}
        active={s.taskList}
        disabled={isDisabled}
        title="Task list"
      >
        <ListChecks className={iconClass} strokeWidth={2} />
      </ToolbarButton>
      <ToolbarButton
        onClick={() => editor?.chain().focus().liftListItem(listItemType).run()}
        disabled={isDisabled || !s.canLift}
        title="Outdent list item"
      >
        <Outdent className={iconClass} strokeWidth={2} />
      </ToolbarButton>
      <ToolbarButton
        onClick={() => editor?.chain().focus().sinkListItem(listItemType).run()}
        disabled={isDisabled || !s.canSink}
        title="Indent list item"
      >
        <Indent className={iconClass} strokeWidth={2} />
      </ToolbarButton>
      <ToolbarButton
        onClick={() => editor?.chain().focus().moveListItemUp().run()}
        disabled={isDisabled || !s.canMoveUp}
        title="Move list item up (Alt+ArrowUp)"
      >
        <ArrowUp className={iconClass} strokeWidth={2} />
      </ToolbarButton>
      <ToolbarButton
        onClick={() => editor?.chain().focus().moveListItemDown().run()}
        disabled={isDisabled || !s.canMoveDown}
        title="Move list item down (Alt+ArrowDown)"
      >
        <ArrowDown className={iconClass} strokeWidth={2} />
      </ToolbarButton>

      <Divider />

      <ToolbarButton
        onClick={() => editor?.chain().focus().toggleBlockquote().run()}
        active={s.blockquote}
        disabled={isDisabled}
        title="Blockquote"
      >
        <Quote className={iconClass} strokeWidth={2} />
      </ToolbarButton>
      <ToolbarButton
        onClick={() => editor?.chain().focus().toggleCodeBlock().run()}
        active={s.codeBlock}
        disabled={isDisabled}
        title="Code block"
      >
        <SquareCode className={iconClass} strokeWidth={2} />
      </ToolbarButton>

      {s.codeBlock && (
        <select
          value={s.codeBlockLanguage}
          onChange={(e) =>
            editor
              ?.chain()
              .focus()
              .updateAttributes("codeBlock", { language: e.target.value || null })
              .run()
          }
          disabled={isDisabled}
          title="Code block language"
          aria-label="Code block language"
          className="ml-0.5 max-w-[8rem] shrink-0 rounded border border-slate-700 bg-slate-900/70 py-0.5 pl-1.5 pr-1 text-xs text-slate-300 outline-none [color-scheme:dark] focus:border-slate-500 disabled:opacity-30"
        >
          <option value="" className="bg-slate-900 text-slate-200">
            Plain
          </option>
          {codeBlockLanguages.map((language) => (
            <option key={language} value={language} className="bg-slate-900 text-slate-200">
              {language}
            </option>
          ))}
        </select>
      )}

      <Divider />

      <ToolbarButton
        onClick={() =>
          editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
        }
        disabled={isDisabled || s.tableActive}
        title="Insert table"
      >
        <Table2 className={iconClass} strokeWidth={2} />
      </ToolbarButton>

      {s.tableActive && (
        <>
          <Divider />
          <ToolbarButton
            onClick={() => editor?.chain().focus().addRowAfter().run()}
            disabled={isDisabled || !s.canAddRow}
            title="Add row below"
          >
            <Rows3 className={iconClass} strokeWidth={2} />
          </ToolbarButton>
          <ToolbarButton
            onClick={() => editor?.chain().focus().addColumnAfter().run()}
            disabled={isDisabled || !s.canAddColumn}
            title="Add column right"
          >
            <Columns3 className={iconClass} strokeWidth={2} />
          </ToolbarButton>
          <ToolbarButton
            onClick={() => editor?.chain().focus().deleteRow().run()}
            disabled={isDisabled || !s.canDeleteRow}
            title="Delete row"
          >
            <TableRowsSplit className={iconClass} strokeWidth={2} />
          </ToolbarButton>
          <ToolbarButton
            onClick={() => editor?.chain().focus().deleteColumn().run()}
            disabled={isDisabled || !s.canDeleteColumn}
            title="Delete column"
          >
            <TableColumnsSplit className={iconClass} strokeWidth={2} />
          </ToolbarButton>
          <ToolbarButton
            onClick={() => editor?.chain().focus().deleteTable().run()}
            disabled={isDisabled || !s.canDeleteTable}
            title="Delete table"
          >
            <Trash2 className={iconClass} strokeWidth={2} />
          </ToolbarButton>
        </>
      )}

      <Divider />

      <ToolbarButton
        onClick={() => editor?.chain().focus().undo().run()}
        disabled={isDisabled || !s.canUndo}
        title="Undo (Ctrl+Z)"
      >
        <Undo2 className={iconClass} strokeWidth={2} />
      </ToolbarButton>
      <ToolbarButton
        onClick={() => editor?.chain().focus().redo().run()}
        disabled={isDisabled || !s.canRedo}
        title="Redo (Ctrl+Y)"
      >
        <Redo2 className={iconClass} strokeWidth={2} />
      </ToolbarButton>

      <Divider />

      <ToolbarButton
        onClick={onOpenSearch}
        disabled={isDisabled}
        title="Find in note (Ctrl+F)"
      >
        <Search className={iconClass} strokeWidth={2} />
      </ToolbarButton>
    </div>
  );
}
