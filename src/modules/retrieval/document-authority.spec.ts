import { describe, expect, it } from 'vitest';

import { documentAuthority } from './document-authority';

function header(status: string): string {
  return `# 制度\n\n| 字段 | 内容 |\n| --- | --- |\n| 文档状态 | ${status} |\n`;
}

describe('documentAuthority', () => {
  it('keeps current documents at full authority', () => {
    expect(documentAuthority(header('现行有效'))).toBe(1);
  });

  it('demotes every non-current status', () => {
    expect(documentAuthority(header('已废止'))).toBeLessThan(0.2);
    expect(documentAuthority(header('已归档'))).toBeLessThan(0.2);
    expect(documentAuthority(header('补充'))).toBeLessThan(1);
    expect(documentAuthority(header('副本'))).toBeLessThan(documentAuthority(header('补充')));
    expect(documentAuthority(header('测试样本'))).toBeLessThan(0.2);
  });

  it('does not penalise documents without a status header', () => {
    expect(documentAuthority('# 普通制度\n正文')).toBe(1);
    expect(documentAuthority(undefined)).toBe(1);
  });
});
