import { describe, expect, it } from 'vitest';

import { chunkMarkdown } from './chunk-markdown';

describe('chunkMarkdown', () => {
  it('splits at sections and prefixes each chunk with its heading breadcrumb', () => {
    const markdown = [
      '# 员工手册',
      '本手册适用于全体员工。',
      '## 年假',
      '员工每年享有五天年假。',
      '### 申请流程',
      '在飞书提交申请，由直属主管审批。',
      '## 病假',
      '病假需提供医院证明。',
      '## 加班',
      '加班需提前申请。',
      '## 出差',
      '出差标准见财务制度。',
    ].join('\n');

    const chunks = chunkMarkdown(markdown);

    expect(chunks.map((chunk) => chunk.contextHeader)).toEqual([
      '# 员工手册',
      '# 员工手册\n## 年假',
      '# 员工手册\n## 病假',
      '# 员工手册\n## 加班',
      '# 员工手册\n## 出差',
    ]);
    expect(chunks.map((chunk) => chunk.content)).toEqual([
      '# 员工手册\n本手册适用于全体员工。',
      '## 年假\n员工每年享有五天年假。\n### 申请流程\n在飞书提交申请，由直属主管审批。',
      '## 病假\n病假需提供医院证明。',
      '## 加班\n加班需提前申请。',
      '## 出差\n出差标准见财务制度。',
    ]);
  });

  it('splits at deeper headings when the document has no dominant level', () => {
    const markdown = [
      '# 员工手册',
      '引言',
      '## 年假',
      '五天。',
      '### 申请',
      '飞书提交。',
      '### 审批',
      '主管审批。',
    ].join('\n');

    const chunks = chunkMarkdown(markdown);

    expect(chunks.map((chunk) => chunk.contextHeader)).toEqual([
      '# 员工手册',
      '# 员工手册\n## 年假',
      '# 员工手册\n## 年假\n### 申请',
      '# 员工手册\n## 年假\n### 审批',
    ]);
  });

  it('ignores headings inside fenced code blocks', () => {
    const markdown = ['# 根', '## A', '## B', '## C', '```md', '## not a heading', '```'].join(
      '\n',
    );

    const chunks = chunkMarkdown(markdown);

    expect(chunks.map((chunk) => chunk.contextHeader)).toEqual([
      '# 根',
      '# 根\n## A',
      '# 根\n## B',
      '# 根\n## C',
    ]);
    expect(chunks.at(-1)?.content).toContain('## not a heading');
  });

  it('keeps preamble before the first heading as a chunk without breadcrumb', () => {
    const markdown = ['封面信息', '', '# 第一章', '正文'].join('\n');

    const chunks = chunkMarkdown(markdown);

    expect(chunks[0]).toMatchObject({ content: '封面信息', contextHeader: '' });
    expect(chunks[1]).toMatchObject({ content: '# 第一章\n正文', contextHeader: '# 第一章' });
  });

  it('returns a single chunk when there are no headings', () => {
    const chunks = chunkMarkdown('普通段落。\n\n第二段。');

    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({
      content: '普通段落。\n\n第二段。',
      contextHeader: '',
      index: 0,
    });
  });

  it('does not emit whitespace-only sections', () => {
    const markdown = ['# A', '', '', '# B', '内容'].join('\n');

    const chunks = chunkMarkdown(markdown);

    expect(chunks.map((chunk) => chunk.content)).toEqual(['# A', '# B\n内容']);
  });

  it('returns no chunks for empty input', () => {
    expect(chunkMarkdown('')).toEqual([]);
  });

  it('returns no chunks for whitespace-only input', () => {
    expect(chunkMarkdown('   \n\n  ')).toEqual([]);
  });

  it('does not close a four-backtick fence on a three-backtick line', () => {
    const markdown = ['# A', '````md', '```', '## not a heading', '````', '## B', '内容'].join(
      '\n',
    );

    const chunks = chunkMarkdown(markdown);

    expect(chunks.map((chunk) => chunk.contextHeader)).toEqual(['# A', '# A\n## B']);
    expect(chunks[0]?.content).toContain('## not a heading');
  });

  it('recognizes CRLF headings and fences', () => {
    const markdown = [
      '# 员工手册',
      '## 年假',
      '````md',
      '```',
      '## not a heading',
      '````',
      '## 病假',
    ].join('\r\n');

    const chunks = chunkMarkdown(markdown);

    expect(chunks.map((chunk) => chunk.contextHeader)).toEqual([
      '# 员工手册',
      '# 员工手册\n## 年假',
      '# 员工手册\n## 病假',
    ]);
    expect(chunks[1]?.content).toContain('## not a heading');
  });

  it('recognizes headings indented by up to three spaces', () => {
    const markdown = ['  # 员工手册', '  ## 年假', '内容', '  ## 病假', '内容'].join('\n');

    const chunks = chunkMarkdown(markdown);

    expect(chunks.map((chunk) => chunk.contextHeader)).toEqual([
      '# 员工手册',
      '# 员工手册\n## 年假',
      '# 员工手册\n## 病假',
    ]);
  });

  it('splits oversized sections and keeps the section breadcrumb', () => {
    const paragraph = '员工每年享有带薪年假。'.repeat(5);
    const markdown = ['# 员工手册', paragraph, paragraph].join('\n');

    const chunks = chunkMarkdown(markdown, { chunkSize: 40, overlap: 10 });

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.content.length <= 40)).toBe(true);
    expect(chunks.every((chunk) => chunk.contextHeader === '# 员工手册')).toBe(true);
    expect(chunks[0]?.content.startsWith('# 员工手册')).toBe(true);
  });
});
