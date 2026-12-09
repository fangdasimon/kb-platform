import { MarkdownFence, parseMarkdownHeading } from './markdown';

export interface DocumentProfile {
  totalChars: number;
  totalLines: number;
  headingCounts: ReadonlyMap<number, number>;
  headingTotal: number;
  hasTables: boolean;
  hasCode: boolean;
  codeRatio: number;
  blankParagraphBreaks: number;
}

export function profileDocument(markdown: string): DocumentProfile {
  const headingCounts = new Map<number, number>();
  let totalLines = 0;
  let headingTotal = 0;
  let hasTables = false;
  let hasCode = false;
  let codeChars = 0;

  if (markdown.length > 0) {
    const fence = new MarkdownFence();
    for (const line of markdown.split('\n')) {
      totalLines += 1;

      const inFence = fence.consume(line);
      if (inFence) {
        hasCode = true;
        if (!/^\s*(`{3,}|~{3,})/.test(line)) {
          codeChars += line.length;
        }
        continue;
      }

      const heading = parseMarkdownHeading(line);
      if (heading) {
        headingTotal += 1;
        headingCounts.set(heading.level, (headingCounts.get(heading.level) ?? 0) + 1);
        continue;
      }

      const trimmed = line.trim();
      if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
        hasTables = true;
      }
    }
  }

  const totalChars = markdown.length;
  return {
    totalChars,
    totalLines,
    headingCounts,
    headingTotal,
    hasTables,
    hasCode,
    codeRatio: totalChars > 0 ? codeChars / totalChars : 0,
    blankParagraphBreaks: countOccurrences(markdown, '\n\n\n'),
  };
}

/**
 * Picks the heading level that should drive section boundaries.
 *
 * The shallowest level with at least three occurrences wins because that is
 * usually the document's structural backbone. Small documents without such a
 * level fall back to the deepest heading present, which still gives usable
 * boundaries for an H1 plus a few H2s.
 */
export function dominantHeadingLevel(profile: DocumentProfile): number {
  if (profile.headingTotal === 0) {
    return 0;
  }

  for (let level = 1; level <= 6; level += 1) {
    if ((profile.headingCounts.get(level) ?? 0) >= 3) {
      return level;
    }
  }

  for (let level = 6; level >= 1; level -= 1) {
    if ((profile.headingCounts.get(level) ?? 0) > 0) {
      return level;
    }
  }

  return 0;
}

function countOccurrences(text: string, needle: string): number {
  if (needle.length === 0) {
    return 0;
  }

  let count = 0;
  let index = text.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = text.indexOf(needle, index + needle.length);
  }
  return count;
}
