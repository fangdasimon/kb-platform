import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import PreviewPage from './PreviewPage.vue';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PreviewPage', () => {
  it('shows the decision, reasons and groups', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            actor: { found: true, unionId: 'u-1', name: '张三', status: 'active' },
            document: {
              id: 'doc-1',
              kbId: 'kb-1',
              title: '薪酬带宽',
              classification: 2,
              aclGroupIds: ['group-1'],
            },
            allowed: false,
            reasons: [{ code: 'CLASSIFICATION_TOO_LOW', message: '密级不足' }],
            clearance: 1,
            groups: [{ id: 'group-1', type: 'dept', name: '人力资源部', classification: 1 }],
            departments: [{ id: 'dept-1', path: '/company/hr', name: '人力资源部' }],
          }),
          { status: 200 },
        ),
      ),
    );
    const wrapper = mount(PreviewPage);
    await wrapper.find('#preview-union').setValue('u-1');
    await wrapper.find('#preview-document').setValue('00000000-0000-4000-8000-000000000001');
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    const calls = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls;
    const url = String(calls[0]?.[0] ?? '');
    expect(url).toContain('unionId=u-1');
    expect(url).toContain('documentId=00000000-0000-4000-8000-000000000001');
    expect(wrapper.text()).toContain('不可访问');
    expect(wrapper.text()).toContain('CLASSIFICATION_TOO_LOW');
    expect(wrapper.text()).toContain('人力资源部');
    expect(wrapper.text()).toContain('/company/hr');
    expect(wrapper.text()).toContain('用户密级 1');
  });

  it('validates the document UUID before calling the API', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const wrapper = mount(PreviewPage);
    await wrapper.find('#preview-union').setValue('u-1');
    await wrapper.find('#preview-document').setValue('not-a-uuid');
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(wrapper.text()).toContain('文档 ID 必须是 UUID');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
