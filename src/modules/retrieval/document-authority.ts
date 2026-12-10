/**
 * Source authority derived from the document header. Current policies outrank
 * supplements, copies and archived versions when relevance is close; unknown
 * formats keep full authority so the ranking degrades to relevance only.
 */
export const DOCUMENT_AUTHORITY = {
  current: 1,
  supplement: 0.5,
  copy: 0.3,
  archived: 0.05,
  testFixture: 0.05,
} as const;

export function documentAuthority(header: string | undefined): number {
  if (!header) {
    return DOCUMENT_AUTHORITY.current;
  }

  const status = /文档状态\s*[|｜]\s*([^\n|]+)/.exec(header)?.[1]?.trim() ?? '';
  if (status.includes('已废止') || status.includes('已归档')) {
    return DOCUMENT_AUTHORITY.archived;
  }
  if (status.includes('补充')) {
    return DOCUMENT_AUTHORITY.supplement;
  }
  if (status.includes('副本')) {
    return DOCUMENT_AUTHORITY.copy;
  }
  if (status.includes('测试样本')) {
    return DOCUMENT_AUTHORITY.testFixture;
  }

  return DOCUMENT_AUTHORITY.current;
}
