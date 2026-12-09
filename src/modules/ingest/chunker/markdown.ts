const MARKDOWN_HEADING_PATTERN = /^(#{1,6})\s+(.+?)(?:[ \t]+#+)?\s*$/;

export interface MarkdownHeading {
  level: number;
  text: string;
}

export function parseMarkdownHeading(line: string): MarkdownHeading | null {
  const match = MARKDOWN_HEADING_PATTERN.exec(line);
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

/**
 * Tracks whether the current line sits inside a fenced code block so that
 * heading-looking lines in code are never treated as document structure.
 */
export class MarkdownFence {
  private marker: '`' | '~' | null = null;

  consume(line: string): boolean {
    const match = /^\s*(`{3,}|~{3,})/.exec(line);
    if (!match) {
      return this.marker !== null;
    }

    const fence = match[1];
    if (!fence) {
      return this.marker !== null;
    }

    if (this.marker === null) {
      this.marker = fence[0] === '`' ? '`' : '~';
      return true;
    }

    if (fence[0] === this.marker) {
      this.marker = null;
    }
    return true;
  }
}
