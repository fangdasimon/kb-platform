import { parseMarkdownHeading } from './markdown';

const MAX_HEADING_LEVEL = 6;

/**
 * Maintains the active Markdown heading path. Pushing a level-N heading pops
 * every entry at level >= N, because preceding siblings and their descendants
 * are no longer in scope.
 */
export class HeadingHierarchy {
  private readonly stack: Array<string | undefined> = new Array<string | undefined>(
    MAX_HEADING_LEVEL,
  );

  observe(line: string): void {
    const heading = parseMarkdownHeading(line);
    if (!heading) {
      return;
    }

    this.stack[heading.level - 1] = heading.text;
    for (let index = heading.level; index < MAX_HEADING_LEVEL; index += 1) {
      this.stack[index] = undefined;
    }
  }

  /** Breadcrumb without hash prefixes, e.g. "Chapter 1 > Section 2". */
  breadcrumb(): string {
    return this.activeHeadings()
      .map((heading) => heading.text)
      .join(' > ');
  }

  /** Breadcrumb as Markdown heading lines, suitable as chunk context. */
  breadcrumbWithHashes(): string {
    return this.activeHeadings()
      .map((heading) => `${'#'.repeat(heading.level)} ${heading.text}`)
      .join('\n');
  }

  private activeHeadings(): Array<{ level: number; text: string }> {
    const headings: Array<{ level: number; text: string }> = [];
    for (let index = 0; index < MAX_HEADING_LEVEL; index += 1) {
      const text = this.stack[index];
      if (text !== undefined) {
        headings.push({ level: index + 1, text });
      }
    }
    return headings;
  }
}
