/** Formats a numeric embedding as the text literal pgvector casts accept. */
export function toVectorLiteral(embedding: number[]): string {
  return `[${embedding.join(',')}]`;
}

/** Parses the text form pgvector returns for a stored vector. */
export function fromVectorLiteral(value: string): number[] {
  const trimmed = value.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) {
    throw new Error('vector literal must be wrapped in brackets');
  }

  const inner = trimmed.slice(1, -1).trim();
  if (inner.length === 0) {
    throw new Error('vector literal is empty');
  }

  return inner.split(',').map((part) => {
    const value = Number(part.trim());
    if (!Number.isFinite(value)) {
      throw new Error('vector literal contains a non-numeric value');
    }
    return value;
  });
}
