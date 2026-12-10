import { describe, expect, it } from 'vitest';

import { buildQaMessages, QA_PROMPT } from './qa.prompt';

describe('qa prompt', () => {
  it('has a stable id and version', () => {
    expect(QA_PROMPT).toEqual({ id: 'qa', version: '1.1.2' });
  });

  it('labels contexts with aliases and keeps internal ids out', () => {
    const messages = buildQaMessages('年假有几天？', [
      { alias: 'c1', title: '员工手册', content: '年假 5 天。' },
      { alias: 'c2', title: '考勤制度', content: '需提前申请。' },
    ]);

    expect(messages).toHaveLength(2);
    expect(messages[1]?.content).toContain('[c1] 文档：员工手册');
    expect(messages[1]?.content).toContain('[c2] 文档：考勤制度');
    expect(messages[1]?.content).toContain('问题：年假有几天？');
    expect(messages[0]?.content).toContain('ZQ-7F3A');
    expect(messages[1]?.content).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/i);
  });
});
