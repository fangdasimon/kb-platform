import { describe, expect, it } from 'vitest';

import { dominantHeadingLevel, profileDocument } from './document-profile';

describe('profileDocument', () => {
  it('counts markdown headings by level outside fenced code blocks', () => {
    const markdown = [
      '# 员工手册',
      '## 年假',
      '### 申请流程',
      '```md',
      '## not a heading',
      '```',
      '## 病假',
      '## 加班',
    ].join('\n');

    const profile = profileDocument(markdown);

    expect(profile.headingTotal).toBe(5);
    expect(profile.headingCounts.get(1)).toBe(1);
    expect(profile.headingCounts.get(2)).toBe(3);
    expect(profile.headingCounts.get(3)).toBe(1);
  });

  it('records total lines and characters', () => {
    const profile = profileDocument('第一行\n第二行');

    expect(profile.totalLines).toBe(2);
    expect(profile.totalChars).toBe(7);
  });

  it('detects fenced code and table rows', () => {
    const profile = profileDocument(
      ['| 项目 | 值 |', '| --- | --- |', '```ts', 'const a = 1;', '```'].join('\n'),
    );

    expect(profile.hasTables).toBe(true);
    expect(profile.hasCode).toBe(true);
  });

  it('returns an empty profile for empty input', () => {
    expect(profileDocument('')).toMatchObject({
      totalLines: 0,
      totalChars: 0,
      headingTotal: 0,
      hasCode: false,
      hasTables: false,
    });
  });

  it('computes code ratio and blank paragraph breaks', () => {
    const markdown = 'text\n```\ncode\n```\n\n\nend';

    const profile = profileDocument(markdown);

    expect(profile.totalChars).toBe(markdown.length);
    expect(profile.codeRatio).toBeCloseTo(4 / markdown.length);
    expect(profile.blankParagraphBreaks).toBe(1);
  });
});

describe('dominantHeadingLevel', () => {
  it('returns 0 when the document has no headings', () => {
    expect(dominantHeadingLevel(profileDocument('plain text'))).toBe(0);
  });

  it('prefers the shallowest level with at least three occurrences', () => {
    const markdown = ['# A', '## B', '## C', '## D', '### E'].join('\n');

    expect(dominantHeadingLevel(profileDocument(markdown))).toBe(2);
  });

  it('falls back to the deepest level present for small documents', () => {
    const markdown = ['# Title', '## Section', '### Subsection'].join('\n');

    expect(dominantHeadingLevel(profileDocument(markdown))).toBe(3);
  });
});
