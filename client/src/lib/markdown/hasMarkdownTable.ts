function isSeparatorLine(line: string): boolean {
  const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|");
  return cells.length > 0 && cells.every((cell) => /^\s*:?-{3,}:?\s*$/.test(cell));
}

function cellCount(line: string): number {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").length;
}

// Detects a GFM table header row followed by its delimiter row.
export function hasMarkdownTable(text: string): boolean {
  const lines = text.split("\n");
  for (let i = 1; i < lines.length; i += 1) {
    if (!lines[i - 1].includes("|") || !isSeparatorLine(lines[i])) continue;
    if (cellCount(lines[i - 1]) === cellCount(lines[i])) return true;
  }
  return false;
}
