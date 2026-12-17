export type CorpusEntry = {
  name: string;
  markdown: string;
  expect: string[];
};

export const markdownCorpus: CorpusEntry[] = [
  {
    name: "headings h1-h3",
    markdown: "# Heading one\n\n## Heading two\n\n### Heading three",
    expect: ["# Heading one", "## Heading two", "### Heading three"],
  },
  {
    name: "inline marks",
    markdown: "**bold** *italic* ~~struck~~ <u>underlined</u> `inline code`",
    expect: ["**bold**", "*italic*", "~~struck~~", "<u>underlined</u>", "`inline code`"],
  },
  {
    name: "fenced code block",
    markdown: "```\nconst x = 1;\n```",
    expect: ["```", "const x = 1;", "```"],
  },
  {
    name: "blockquote",
    markdown: "> quoted text",
    expect: ["> quoted text"],
  },
  {
    name: "bulleted list",
    markdown: "- first\n- second",
    expect: ["- first", "- second"],
  },
  {
    name: "ordered list",
    markdown: "1. first\n2. second",
    expect: ["1. first", "2. second"],
  },
  {
    name: "nested list",
    markdown: "- parent\n  - child",
    expect: ["- parent", "  - child"],
  },
  {
    name: "task list",
    markdown: "- [ ] todo\n- [x] done",
    expect: ["- [ ] todo", "- [x] done"],
  },
  {
    name: "gfm table with bold cell (#91)",
    markdown: "| Name | Value |\n| --- | --- |\n| **one** | two |\n| three | four |",
    expect: ["| Name", "| Value |", "**one**", "| three"],
  },
  {
    name: "link",
    markdown: "[label](https://example.com)",
    expect: ["[label](https://example.com)"],
  },
  {
    name: "horizontal rule",
    markdown: "---",
    expect: ["---"],
  },
  {
    name: "multiple paragraphs",
    markdown: "first paragraph\n\nsecond paragraph",
    expect: ["first paragraph", "\n\n", "second paragraph"],
  },
  {
    name: "adjacent lists join (#88)",
    markdown: "- a\n- b\n\n- c",
    expect: ["- a\n- b\n- c"],
  },
  {
    name: "clipboard markdown shape (#118)",
    markdown: "## Title\n\nfirst **bold** line\n\nsecond paragraph",
    expect: ["## Title", "**bold**", "\n\n", "second paragraph"],
  },
];
