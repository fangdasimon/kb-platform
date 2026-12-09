import { dominantHeadingLevel, profileDocument } from './document-profile';
import { HeadingHierarchy } from './heading-hierarchy';
import { MarkdownFence, parseMarkdownHeading } from './markdown';
import { DEFAULT_CHUNK_SIZE, splitText } from './text-splitter';

export interface MarkdownChunk {
  content: string;
  contextHeader: string;
  index: number;
}

export interface MarkdownSection {
  content: string;
  contextHeader: string;
}

export interface ChunkMarkdownOptions {
  chunkSize?: number;
  overlap?: number;
}

interface HeadingBoundary {
  offset: number;
  line: string;
}

/**
 * Splits Markdown at the document's dominant heading level and prefixes each
 * section with its active heading path. Oversized sections are split further
 * by the text splitter; every sub-chunk keeps the section breadcrumb. A
 * leading preamble before the first heading becomes its own chunk with an
 * empty context header.
 */
export function chunkMarkdown(
  markdown: string,
  options: ChunkMarkdownOptions = {},
): MarkdownChunk[] {
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const chunks: MarkdownChunk[] = [];

  for (const section of splitMarkdownSections(markdown)) {
    const contents =
      section.content.length <= chunkSize ? [section.content] : splitText(section.content, options);
    for (const content of contents) {
      chunks.push(buildChunk(content, section.contextHeader, chunks.length));
    }
  }

  return chunks;
}

/**
 * Returns heading-aware sections without applying the chunk size budget.
 * Parent/child chunking uses the sections as its semantic boundary.
 */
export function splitMarkdownSections(markdown: string): MarkdownSection[] {
  const normalized = markdown.replace(/\r\n/g, '\n');
  if (normalized.trim().length === 0) {
    return [];
  }

  const profile = profileDocument(normalized);
  const primaryLevel = dominantHeadingLevel(profile);
  if (primaryLevel === 0) {
    return [{ content: normalized.trim(), contextHeader: '' }];
  }

  const boundaries = findHeadingBoundaries(normalized, primaryLevel);
  if (boundaries.length <= 1) {
    return [{ content: normalized.trim(), contextHeader: leadingBreadcrumb(normalized) }];
  }

  const hierarchy = new HeadingHierarchy();
  const sections: MarkdownSection[] = [];

  for (let index = 0; index < boundaries.length; index += 1) {
    const boundary = boundaries[index];
    if (!boundary) {
      continue;
    }

    if (boundary.line.length > 0) {
      hierarchy.observe(boundary.line);
    }

    const end = boundaries[index + 1]?.offset ?? normalized.length;
    const content = normalized.slice(boundary.offset, end).trim();
    if (content.length === 0) {
      continue;
    }

    sections.push({ content, contextHeader: hierarchy.breadcrumbWithHashes() });
  }

  return sections;
}

function buildChunk(content: string, contextHeader: string, index = 0): MarkdownChunk {
  return { content: content.trim(), contextHeader, index };
}

function leadingBreadcrumb(markdown: string): string {
  const firstLine = markdown.split('\n', 1)[0];
  if (!firstLine) {
    return '';
  }

  const hierarchy = new HeadingHierarchy();
  hierarchy.observe(firstLine);
  return hierarchy.breadcrumbWithHashes();
}

/**
 * Finds section starts: offset 0 plus every heading at or above the dominant
 * level, ignoring heading-like lines inside fenced code blocks.
 */
function findHeadingBoundaries(markdown: string, primaryLevel: number): HeadingBoundary[] {
  const boundaries: HeadingBoundary[] = [{ offset: 0, line: '' }];
  const fence = new MarkdownFence();
  let offset = 0;

  for (const line of markdown.split('\n')) {
    const inFence = fence.consume(line);
    if (!inFence) {
      const heading = parseMarkdownHeading(line);
      if (heading && heading.level <= primaryLevel) {
        if (offset === 0) {
          boundaries[0] = { offset: 0, line };
        } else {
          boundaries.push({ offset, line });
        }
      }
    }

    offset += line.length + 1;
  }

  return boundaries;
}
