import { describe, it, expect, vi } from "vitest";
import { render, waitFor, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MarkdownManager } from "@tiptap/markdown";
import NoteEditor from "../NoteEditor";

function getEditable(container: HTMLElement): HTMLElement {
  return container.querySelector(".ProseMirror") as HTMLElement;
}

type SelectionWithModify = Selection & { modify?: (...args: unknown[]) => void };

// jsdom has no layout, so point ProseMirror's posAtCoords at the clicked element.
async function clickInEditor(
  target: HTMLElement,
  user: ReturnType<typeof userEvent.setup>,
): Promise<void> {
  const original = document.elementFromPoint;
  const selectionProto = window.Selection?.prototype as SelectionWithModify | undefined;
  const addedModify = !!selectionProto && typeof selectionProto.modify !== "function";
  if (selectionProto && addedModify) selectionProto.modify = () => {};
  document.elementFromPoint = () => target;
  try {
    await user.click(target);
  } finally {
    document.elementFromPoint = original;
    if (selectionProto && addedModify) Reflect.deleteProperty(selectionProto, "modify");
  }
}

function lastCallArg(mock: { mock: { calls: unknown[][] } }): string {
  const calls = mock.mock.calls;
  return calls[calls.length - 1][0] as string;
}

describe("NoteEditor save debounce", () => {
  it("does not serialize markdown on every keystroke", async () => {
    // getMarkdown is an own property assigned per editor instance, so spy on the serializer it calls.
    const spy = vi.spyOn(MarkdownManager.prototype, "serialize");
    const user = userEvent.setup();
    const onChange = vi.fn();

    const { container } = render(
      <NoteEditor noteId="perf-1" content="start" onChange={onChange} disabled={false} />,
    );

    const editable = getEditable(container);
    editable.focus();

    await user.type(editable, "abc");

    expect(editable.textContent).toContain("abc");
    expect(spy).not.toHaveBeenCalled();

    await waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: 2000 });

    expect(lastCallArg(onChange)).toContain("abc");
    expect(spy).toHaveBeenCalled();

    spy.mockRestore();
  });
});

describe("NoteEditor formatting commands", () => {
  it("wraps selected text in underline when using the toolbar button", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    const { container } = render(
      <NoteEditor noteId="underline-1" content="hello" onChange={onChange} disabled={false} />,
    );

    const editable = getEditable(container);
    editable.focus();
    await user.keyboard("{Control>}a{/Control}");
    await user.click(screen.getByTitle("Underline (Ctrl+U)"));

    await waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: 2000 });
    expect(lastCallArg(onChange)).toContain("<u>hello</u>");
  });
});

describe("NoteEditor task lists", () => {
  it("renders task checkboxes and emits markdown after toggling", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    const { container } = render(
      <NoteEditor
        noteId="task-1"
        content={"- [ ] todo\n- [x] done"}
        onChange={onChange}
        disabled={false}
      />,
    );

    const boxes = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(boxes).toHaveLength(2);
    expect(boxes[0].checked).toBe(false);
    expect(boxes[1].checked).toBe(true);

    await user.click(boxes[0]);

    await waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: 2000 });
    expect(lastCallArg(onChange)).toContain("- [x] todo");
  });
});

describe("NoteEditor tables", () => {
  it("renders a GFM table with header cells and inline marks", () => {
    const onChange = vi.fn();

    const { container } = render(
      <NoteEditor
        noteId="table-1"
        content={"| Name | Value |\n| --- | --- |\n| **one** | two |\n| three | four |"}
        onChange={onChange}
        disabled={false}
      />,
    );

    expect(container.querySelector("table")).not.toBeNull();
    expect(container.querySelectorAll("th")).toHaveLength(2);
    expect(container.querySelector("td strong")?.textContent).toBe("one");
    expect(container.querySelector("table")?.textContent).toContain("four");
  });
});

describe("NoteEditor list reordering", () => {
  it("moves a list item up and down via toolbar buttons", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    const { container } = render(
      <NoteEditor noteId="reorder-1" content={"- a\n- b"} onChange={onChange} disabled={false} />,
    );

    const items = container.querySelectorAll("li");
    expect([...items].map((item) => item.textContent)).toEqual(["a", "b"]);

    const secondParagraph = items[1].querySelector("p") as HTMLElement;
    await clickInEditor(secondParagraph, user);

    const moveUp = screen.getByTitle("Move list item up (Alt+ArrowUp)");
    const moveDown = screen.getByTitle("Move list item down (Alt+ArrowDown)");
    await waitFor(() => expect(moveUp).not.toBeDisabled());

    await user.click(moveUp);
    await waitFor(() => {
      const texts = [...container.querySelectorAll("li")].map((item) => item.textContent);
      expect(texts).toEqual(["b", "a"]);
    });
    await waitFor(() => expect(moveDown).not.toBeDisabled());

    await user.click(moveDown);
    await waitFor(() => {
      const texts = [...container.querySelectorAll("li")].map((item) => item.textContent);
      expect(texts).toEqual(["a", "b"]);
    });
  });
});

describe("NoteEditor search", () => {
  it("highlights matches, navigates, and clears on Escape", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    const { container } = render(
      <NoteEditor
        noteId="search-1"
        content="alpha beta alpha"
        onChange={onChange}
        disabled={false}
      />,
    );

    await user.click(screen.getByTitle("Find in note (Ctrl+F)"));
    const input = await screen.findByLabelText("Find in note");

    await user.type(input, "alpha");

    await waitFor(() => expect(screen.getByText(/^[01]\/2$/)).toBeInTheDocument(), {
      timeout: 2000,
    });
    await waitFor(
      () => expect(container.querySelectorAll(".find-and-replace-result")).toHaveLength(2),
      { timeout: 2000 },
    );

    await user.click(screen.getByLabelText("Next match"));
    await waitFor(() =>
      expect(container.querySelector(".find-and-replace-result-current")).not.toBeNull(),
    );

    input.focus();
    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByLabelText("Find in note")).toBeNull());
    await waitFor(() =>
      expect(container.querySelectorAll(".find-and-replace-result")).toHaveLength(0),
    );
  });
});

describe("NoteEditor search scroll", () => {
  it("scrolls the highlighted match into view even while the search input has focus", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    const rect = (top: number, bottom: number, height: number) =>
      ({ top, bottom, height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    const spy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains("find-and-replace-result-current")) return rect(800, 820, 20);
        if (this.classList.contains("note-editor")) return rect(0, 400, 400);
        return originalRect.call(this);
      });

    try {
      const { container } = render(
        <NoteEditor
          noteId="search-scroll-1"
          content={"alpha beta alpha"}
          onChange={onChange}
          disabled={false}
        />,
      );

      await user.click(screen.getByTitle("Find in note (Ctrl+F)"));
      const input = await screen.findByLabelText("Find in note");
      await user.type(input, "alpha");

      await waitFor(() => expect(screen.getByText(/^[01]\/2$/)).toBeInTheDocument(), {
        timeout: 2000,
      });
      await user.click(screen.getByLabelText("Next match"));

      const scroller = container.querySelector(".note-editor") as HTMLElement;
      await waitFor(() => expect(scroller.scrollTop).toBeGreaterThan(0), { timeout: 2000 });
    } finally {
      spy.mockRestore();
    }
  });
});

describe("NoteEditor table controls", () => {
  it("inserts a table and adds a column from the toolbar", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    const { container } = render(
      <NoteEditor noteId="table-controls-1" content="start" onChange={onChange} disabled={false} />,
    );

    await user.click(screen.getByTitle("Insert table"));
    await waitFor(() => expect(container.querySelector("table")).not.toBeNull());
    expect(container.querySelectorAll("th")).toHaveLength(3);

    const cell = container.querySelector("td") as HTMLElement;
    await clickInEditor(cell, user);

    const addColumn = await screen.findByTitle("Add column right");
    await waitFor(() => expect(addColumn).not.toBeDisabled());
    await user.click(addColumn);

    await waitFor(() => expect(container.querySelectorAll("th")).toHaveLength(4));
    await waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: 2000 });
    expect(lastCallArg(onChange)).toContain("| --- | --- | --- | --- |");
  });
});

describe("NoteEditor code block language", () => {
  it("shows the language selector inside a code block and updates markdown", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    const { container } = render(
      <NoteEditor
        noteId="code-lang-1"
        content={"```\nfn main() {}\n```"}
        onChange={onChange}
        disabled={false}
      />,
    );

    const code = container.querySelector("pre code") as HTMLElement;
    await clickInEditor(code, user);

    const select = await screen.findByLabelText("Code block language");
    await user.selectOptions(select, "rust");

    await waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: 2000 });
    expect(lastCallArg(onChange)).toContain("```rust");
    await waitFor(() => expect(container.querySelector(".hljs-keyword")?.textContent).toBe("fn"));
  });
});

describe("NoteEditor toolbar reactivity", () => {
  it("updates active button styles when the selection moves", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    const { container } = render(
      <NoteEditor
        noteId="toolbar-1"
        content={"# Title\n\nplain"}
        onChange={onChange}
        disabled={false}
      />,
    );

    const editable = getEditable(container);
    const heading = editable.querySelector("h1") as HTMLElement;
    const paragraph = editable.querySelector("p") as HTMLElement;

    await clickInEditor(heading, user);
    await waitFor(() => expect(screen.getByTitle("Heading 1")).toHaveClass("bg-slate-600"));

    await clickInEditor(paragraph, user);
    await waitFor(() => expect(screen.getByTitle("Heading 1")).not.toHaveClass("bg-slate-600"));
    expect(screen.getByTitle("Bullet list")).not.toHaveClass("bg-slate-600");
  });
});

describe("NoteEditor remote content updates", () => {
  it("applies remote content when idle and preserves local edits", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    const { container, rerender } = render(
      <NoteEditor noteId="remote-1" content="old" onChange={onChange} disabled={false} />,
    );
    const editable = getEditable(container);
    expect(editable.textContent).toContain("old");

    rerender(<NoteEditor noteId="remote-1" content="new" onChange={onChange} disabled={false} />);

    await waitFor(() => expect(editable.textContent).toContain("new"), { timeout: 2000 });

    editable.focus();
    await user.type(editable, "x");

    rerender(
      <NoteEditor
        noteId="remote-1"
        content="remote overwrite"
        onChange={onChange}
        disabled={false}
      />,
    );

    expect(editable.textContent).not.toContain("remote overwrite");
    expect(editable.textContent).toContain("new");
    expect(editable.textContent).toContain("x");
  });
});
