import { dominantHeadingLevel, profileDocument } from './document-profile';
import { HeadingHierarchy } from './heading-hierarchy';
import { MarkdownFence, parseMarkdownHeading } from './markdown';
import { DEFAULT_CHUNK_SIZE, splitText } from './text-splitter';

export interface MarkdownChunk {
  content: string;
  contextHeader: string;
  index: number;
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
  if (markdown.trim().length === 0) {
    return [];
  }

  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const profile = profileDocument(markdown);
  const primaryLevel = dominantHeadingLevel(profile);
  if (primaryLevel === 0) {
    return toChunks(splitText(markdown, options), '');
  }

  const boundaries = findHeadingBoundaries(markdown, primaryLevel);
  if (boundaries.length <= 1) {
    return toChunks(splitText(markdown, options), leadingBreadcrumb(markdown));
  }

  const hierarchy = new HeadingHierarchy();
  const chunks: MarkdownChunk[] = [];

  for (let index = 0; index < boundaries.length; index += 1) {
    const boundary = boundaries[index];
    if (!boundary) {
      continue;
    }

    if (boundary.line.length > 0) {
      hierarchy.observe(boundary.line);
    }

    const end = boundaries[index + 1]?.offset ?? markdown.length;
    const content = markdown.slice(boundary.offset, end).trim();
    if (content.length === 0) {
      continue;
    }

    const contextHeader = hierarchy.breadcrumbWithHashes();
    const sectionChunks = content.length <= chunkSize ? [content] : splitText(content, options);
    for (const sectionChunk of sectionChunks) {
      chunks.push(buildChunk(sectionChunk, contextHeader, chunks.length));
    }
  }

  return chunks;
}

function toChunks(contents: readonly string[], contextHeader: string): MarkdownChunk[] {
  return contents.map((content, index) => buildChunk(content, contextHeader, index));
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
