import { describe, it, expect } from "vitest";
import { hasMarkdownTable } from "../hasMarkdownTable";

describe("hasMarkdownTable", () => {
  it("detects standard GFM tables", () => {
    expect(hasMarkdownTable("| a | b |\n| --- | --- |\n| 1 | 2 |")).toBe(true);
    expect(hasMarkdownTable("a | b\n--- | ---\n1 | 2")).toBe(true);
    expect(hasMarkdownTable("| a | b |\n| :--- | ---: |\n| 1 | 2 |")).toBe(true);
  });

  it("detects a table inside surrounding text", () => {
    expect(hasMarkdownTable("intro\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\noutro")).toBe(true);
  });

  it("rejects text without a delimiter row", () => {
    expect(hasMarkdownTable("| a | b |\n| 1 | 2 |")).toBe(false);
    expect(hasMarkdownTable("a | b\n1 | 2")).toBe(false);
  });

  it("rejects mismatched header and delimiter cell counts", () => {
    expect(hasMarkdownTable("| a | b |\n| --- |")).toBe(false);
  });

  it("rejects plain prose with pipes", () => {
    expect(hasMarkdownTable("use a | b for alternation")).toBe(false);
  });
});
