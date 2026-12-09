import { splitMarkdownSections } from './chunk-markdown';
import { splitText } from './text-splitter';

export const DEFAULT_PARENT_CHUNK_SIZE = 4096;
export const DEFAULT_CHILD_CHUNK_SIZE = 384;
export const DEFAULT_CHILD_CHUNK_OVERLAP = 76;

export interface MarkdownChildChunk {
  content: string;
  contextHeader: string;
}

export interface MarkdownParentChunk {
  content: string;
  contextHeader: string;
  children: MarkdownChildChunk[];
}

export interface ParentChildChunkOptions {
  parentSize?: number;
  childSize?: number;
  childOverlap?: number;
}

/**
 * Builds parent/child chunks for indexing. Parents keep a semantic section
 * within 4096 characters and are stored for context only; children are the
 * searchable units (384 characters, 76 overlap) and are always fully
 * contained in their parent.
 */
export function chunkMarkdownParentChild(
  markdown: string,
  options: ParentChildChunkOptions = {},
): MarkdownParentChunk[] {
  const parentSize = options.parentSize ?? DEFAULT_PARENT_CHUNK_SIZE;
  const childSize = options.childSize ?? DEFAULT_CHILD_CHUNK_SIZE;
  const childOverlap = options.childOverlap ?? DEFAULT_CHILD_CHUNK_OVERLAP;

  if (!Number.isInteger(parentSize) || parentSize <= 0) {
    throw new Error('parentSize must be a positive integer');
  }
  if (!Number.isInteger(childSize) || childSize <= 0) {
    throw new Error('childSize must be a positive integer');
  }
  if (!Number.isInteger(childOverlap) || childOverlap < 0 || childOverlap >= childSize) {
    throw new Error('childOverlap must be an integer between 0 and childSize - 1');
  }
  if (childSize >= parentSize) {
    throw new Error('childSize must be smaller than parentSize');
  }

  const parents: MarkdownParentChunk[] = [];

  for (const section of splitMarkdownSections(markdown)) {
    const parentContents =
      section.content.length <= parentSize
        ? [section.content]
        : splitText(section.content, { chunkSize: parentSize, overlap: 0 });

    for (const parentContent of parentContents) {
      const childContents =
        parentContent.length <= childSize
          ? [parentContent]
          : splitText(parentContent, { chunkSize: childSize, overlap: childOverlap });

      parents.push({
        content: parentContent,
        contextHeader: section.contextHeader,
        children: childContents.map((content) => ({
          content,
          contextHeader: section.contextHeader,
        })),
      });
    }
  }

  return parents;
}
