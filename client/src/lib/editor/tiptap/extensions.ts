import type { Extensions } from "@tiptap/core";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { TableKit } from "@tiptap/extension-table";
import { TaskList } from "@tiptap/extension-task-list";
import { TaskItem } from "@tiptap/extension-task-item";
import { FindAndReplace } from "@tiptap/extension-find-and-replace";
import { JoinLists } from "./joinLists";
import { MoveListItem } from "./moveListItem";

// StarterKit already bundles Underline and Link in 3.35, do not add them again.
export const editorExtensions: Extensions = [
  StarterKit,
  Markdown.configure({ markedOptions: { gfm: true } }),
  TableKit.configure({ table: { resizable: false } }),
  TaskList,
  TaskItem.configure({ nested: true }),
  FindAndReplace.configure({ injectCSS: true, searchDebounceMs: 200 }),
  JoinLists,
  MoveListItem,
];
