/** Formats a numeric embedding as the text literal pgvector casts accept. */
export function toVectorLiteral(embedding: number[]): string {
  return `[${embedding.join(',')}]`;
}
