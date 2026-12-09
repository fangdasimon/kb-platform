export interface SplitTextOptions {
  chunkSize?: number;
  overlap?: number;
  separators?: readonly string[];
}

export const DEFAULT_CHUNK_SIZE = 512;
export const DEFAULT_CHUNK_OVERLAP = 80;
export const DEFAULT_SEPARATORS: readonly string[] = ['\n\n', '\n', '。'];

/**
 * Splits text into size-bounded chunks. Separators are tried in priority
 * order and only oversized pieces recurse into the next separator. Chunks
 * overlap by whole units, so a boundary never cuts through a word or sentence
 * that a separator already identified.
 */
export function splitText(text: string, options: SplitTextOptions = {}): string[] {
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const overlap = options.overlap ?? Math.min(DEFAULT_CHUNK_OVERLAP, chunkSize - 1);
  const separators = options.separators ?? DEFAULT_SEPARATORS;

  if (!Number.isInteger(chunkSize) || chunkSize <= 0) {
    throw new Error('chunkSize must be a positive integer');
  }
  if (!Number.isInteger(overlap) || overlap < 0 || overlap >= chunkSize) {
    throw new Error('overlap must be an integer between 0 and chunkSize - 1');
  }

  const input = text.replace(/\r\n/g, '\n').trim();
  if (input.length === 0) {
    return [];
  }
  if (input.length <= chunkSize) {
    return [input];
  }

  const units = splitRecursive(input, separators, chunkSize);
  return mergeUnits(units, chunkSize, overlap).filter((chunk) => chunk.trim().length > 0);
}

function splitRecursive(text: string, separators: readonly string[], chunkSize: number): string[] {
  if (text.length <= chunkSize) {
    return [text];
  }

  for (let index = 0; index < separators.length; index += 1) {
    const separator = separators[index];
    if (!separator) {
      continue;
    }

    const pieces = splitKeepingSeparator(text, separator);
    if (pieces.length <= 1) {
      continue;
    }

    const remaining = separators.slice(index + 1);
    const units: string[] = [];
    for (const piece of pieces) {
      if (piece.length <= chunkSize) {
        units.push(piece);
      } else if (remaining.length > 0) {
        units.push(...splitRecursive(piece, remaining, chunkSize));
      } else {
        units.push(...hardSplit(piece, chunkSize));
      }
    }
    return units;
  }

  return hardSplit(text, chunkSize);
}

/** Splits after every separator occurrence, keeping the separator on the left. */
function splitKeepingSeparator(text: string, separator: string): string[] {
  const pieces: string[] = [];
  let start = 0;

  let index = text.indexOf(separator, start);
  while (index !== -1) {
    pieces.push(text.slice(start, index + separator.length));
    start = index + separator.length;
    index = text.indexOf(separator, start);
  }

  if (start < text.length) {
    pieces.push(text.slice(start));
  }

  return pieces.filter((piece) => piece.length > 0);
}

/** Last-resort split for text without usable separators; prefers whitespace. */
function hardSplit(text: string, chunkSize: number): string[] {
  const pieces: string[] = [];
  let start = 0;

  while (start < text.length) {
    let end = Math.min(start + chunkSize, text.length);
    if (end < text.length) {
      const whitespaceBreak = findWhitespaceBreak(text, start, end);
      if (whitespaceBreak > start) {
        end = whitespaceBreak;
      }
    }
    pieces.push(text.slice(start, end));
    start = end;
  }

  return pieces;
}

function findWhitespaceBreak(text: string, start: number, end: number): number {
  for (let index = end - 1; index >= start; index -= 1) {
    if (/\s/.test(text[index] ?? '')) {
      return index + 1;
    }
  }
  return start;
}

function mergeUnits(units: readonly string[], chunkSize: number, overlap: number): string[] {
  const chunks: string[] = [];
  let current: string[] = [];
  let currentLength = 0;

  for (const unit of units) {
    if (currentLength + unit.length > chunkSize && current.length > 0) {
      chunks.push(current.join(''));
      current = tailOverlap(current, overlap);
      currentLength = current.reduce((total, item) => total + item.length, 0);

      while (current.length > 0 && currentLength + unit.length > chunkSize) {
        const removed = current.shift();
        currentLength -= removed?.length ?? 0;
      }
    }

    current.push(unit);
    currentLength += unit.length;
  }

  if (current.length > 0) {
    chunks.push(current.join(''));
  }

  return chunks;
}

/**
 * Prefers trailing whole units that fit inside the overlap budget so a
 * boundary never cuts a word or sentence. When the last unit alone exceeds
 * the budget, falls back to a suffix of that unit trimmed to the first
 * sentence/word boundary, or no overlap when no boundary exists.
 */
function tailOverlap(units: readonly string[], overlap: number): string[] {
  if (overlap <= 0) {
    return [];
  }

  const tail: string[] = [];
  let length = 0;
  for (let index = units.length - 1; index >= 0; index -= 1) {
    const unit = units[index];
    if (unit === undefined || length + unit.length > overlap) {
      break;
    }
    tail.unshift(unit);
    length += unit.length;
  }
  if (tail.length > 0) {
    return tail;
  }

  const lastUnit = units[units.length - 1];
  if (lastUnit === undefined) {
    return [];
  }

  const window = lastUnit.slice(-overlap);
  const boundary = findSemanticBoundary(window);
  return boundary > 0 ? [window.slice(boundary)] : [];
}

function findSemanticBoundary(text: string): number {
  for (let index = 0; index < text.length - 1; index += 1) {
    if (/[\s。！？；，、,.!?;]/.test(text[index] ?? '')) {
      return index + 1;
    }
  }
  return 0;
}
