import { generateHTML, type Extensions, type JSONContent, type MarkdownTokenizer } from "@tiptap/core";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { Table, TableKit, renderTableToMarkdown } from "@tiptap/extension-table";
import { TaskList } from "@tiptap/extension-task-list";
import { TaskItem } from "@tiptap/extension-task-item";
import { CodeBlockLowlight } from "@tiptap/extension-code-block-lowlight";
import { FindAndReplace } from "@tiptap/extension-find-and-replace";
import { common, createLowlight } from "lowlight";
import { JoinLists } from "./joinLists";
import { MoveListItem } from "./moveListItem";

const lowlight = createLowlight(common);

export const codeBlockLanguages = lowlight.listLanguages();

const stockTaskListTokenizer = (
  TaskList as unknown as { config: { markdownTokenizer: MarkdownTokenizer } }
).config.markdownTokenizer;
const TASK_ITEM_LINE = /^[ \t]*[-+*][ \t]+\[[ xX]\][ \t]+/;

// Returns the slice of src that can belong to the task list starting at index 0.
function taskListWindow(src: string): string | null {
  let lineStart = 0;
  while (lineStart < src.length) {
    const lineEnd = src.indexOf("\n", lineStart);
    const line = src.slice(lineStart, lineEnd === -1 ? src.length : lineEnd);

    if (line.trim() === "") {
      // A blank line ends the list unless the following block is indented.
      let next = lineEnd + 1;
      let indented = false;
      while (next < src.length) {
        const nextEnd = src.indexOf("\n", next);
        const candidate = src.slice(next, nextEnd === -1 ? src.length : nextEnd);
        if (candidate.trim() !== "") {
          indented = /^[ \t]/.test(candidate);
          break;
        }
        next = nextEnd === -1 ? src.length : nextEnd + 1;
      }
      if (!indented) return lineStart === 0 ? null : src.slice(0, lineStart);
    } else if (!/^[ \t]/.test(line) && !TASK_ITEM_LINE.test(line)) {
      return lineStart === 0 ? null : src.slice(0, lineStart);
    }

    if (lineEnd === -1) break;
    lineStart = lineEnd + 1;
  }
  return src;
}

// marked probes every block tokenizer for every token, and the stock task-list
// tokenizer splits its whole input before checking for a task item.
const FastTaskList = TaskList.extend({
  markdownTokenizer: {
    ...stockTaskListTokenizer,
    tokenize(src, tokens, lexer) {
      if (!TASK_ITEM_LINE.test(src)) return undefined;
      const window = taskListWindow(src);
      if (window === null) return undefined;
      return stockTaskListTokenizer.tokenize(window, tokens, lexer);
    },
  },
});

function hasNestedTable(node: JSONContent): boolean {
  return (node.content ?? []).some(
    (child) => child.type === "table" || hasNestedTable(child),
  );
}

// GFM cells cannot carry nested tables, so tables containing one round-trip as HTML.
const NestedTable = Table.extend({
  renderMarkdown(node, helpers) {
    if (!hasNestedTable(node)) return renderTableToMarkdown(node, helpers);
    return `\n${generateHTML({ type: "doc", content: [node] }, editorExtensions)}\n`;
  },
});

export const editorExtensions: Extensions = [
  StarterKit.configure({ codeBlock: false }),
  Markdown.configure({ markedOptions: { gfm: true } }),
  TableKit.configure({ table: false }),
  NestedTable.configure({ resizable: false }),
  FastTaskList,
  TaskItem.configure({ nested: true, HTMLAttributes: { "data-type": "taskItem" } }),
  CodeBlockLowlight.configure({ lowlight }),
  FindAndReplace.configure({ injectCSS: true, searchDebounceMs: 200 }),
  JoinLists,
  MoveListItem,
];
