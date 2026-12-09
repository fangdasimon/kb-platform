const MARKDOWN_HEADING_PATTERN = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/;

export interface MarkdownHeading {
  level: number;
  text: string;
}

export function parseMarkdownHeading(line: string): MarkdownHeading | null {
  const normalized = stripCarriageReturn(line);
  const match = MARKDOWN_HEADING_PATTERN.exec(normalized);
  if (!match) {
    return null;
  }

  const hashes = match[1];
  const text = match[2];
  if (!hashes || !text) {
    return null;
  }

  return { level: hashes.length, text: text.trim() };
}

function stripCarriageReturn(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}

/**
 * Tracks whether the current line sits inside a fenced code block so that
 * heading-looking lines in code are never treated as document structure.
 * A fence only closes on the same character with at least the opening length
 * and nothing but whitespace after it, so nested shorter fences stay literal.
 */
export class MarkdownFence {
  private marker: { char: '`' | '~'; length: number } | null = null;

  consume(line: string): boolean {
    const normalized = line.endsWith('\r') ? line.slice(0, -1) : line;
    const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(normalized);
    if (!match) {
      return this.marker !== null;
    }

    const fence = match[1];
    if (!fence) {
      return this.marker !== null;
    }

    if (this.marker === null) {
      this.marker = { char: fence[0] === '`' ? '`' : '~', length: fence.length };
      return true;
    }

    const rest = match[2] ?? '';
    if (fence[0] === this.marker.char && fence.length >= this.marker.length && rest.trim() === '') {
      this.marker = null;
    }
    return true;
  }
}
