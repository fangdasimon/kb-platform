import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import AuditPage from './AuditPage.vue';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AuditPage', () => {
  it('renders audit rows and denied reasons', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            items: [
              {
                id: 'audit-1',
                actorId: 'employee-1',
                action: 'qa.answer',
                resourceType: 'document',
                resourceId: 'doc-1',
                result: 'denied',
                reason: 'ACL_DENIED',
                ip: '127.0.0.1',
                createdAt: '2026-12-12T00:00:00Z',
              },
            ],
            nextCursor: null,
          }),
          { status: 200 },
        ),
      ),
    );
    const wrapper = mount(AuditPage);
    await flushPromises();
    expect(wrapper.text()).toContain('qa.answer');
    expect(wrapper.text()).toContain('denied');
    expect(wrapper.text()).toContain('ACL_DENIED');
  });
  it('sends all filters and validates UUID/ISO values', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 }),
      );
    vi.stubGlobal('fetch', fetchMock);
    const wrapper = mount(AuditPage);
    await flushPromises();

    await wrapper.find('#audit-actor').setValue('00000000-0000-4000-8000-000000000001');
    await wrapper.find('#audit-resource-id').setValue('00000000-0000-4000-8000-000000000002');
    await wrapper.find('#audit-action').setValue('qa.answer');
    await wrapper.find('#audit-resource').setValue('document');
    await wrapper.find('#audit-from').setValue('2026-12-01T00:00:00Z');
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    const url = String(fetchMock.mock.calls.at(-1)?.[0]);
    expect(url).toContain('actorId=00000000-0000-4000-8000-000000000001');
    expect(url).toContain('resourceId=00000000-0000-4000-8000-000000000002');
    expect(url).toContain('action=qa.answer');
    expect(url).toContain('resourceType=document');
    expect(url).toContain('from=2026-12-01T00%3A00%3A00.000Z');
    expect(url).toContain('limit=50');

    await wrapper.find('#audit-actor').setValue('not-a-uuid');
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(wrapper.text()).toContain('操作者 ID 必须是 UUID');
    wrapper.unmount();
  });

  it('pages forward and back with the cursor', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            items: [
              {
                id: 'audit-1',
                actorId: null,
                action: 'a.one',
                resourceType: 'document',
                resourceId: null,
                result: 'allowed',
                reason: null,
                ip: null,
                createdAt: '2026-12-12T00:00:00Z',
              },
            ],
            nextCursor: 'cursor-1',
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            items: [
              {
                id: 'audit-2',
                actorId: null,
                action: 'a.two',
                resourceType: 'document',
                resourceId: null,
                result: 'denied',
                reason: 'ACL_DENIED',
                ip: null,
                createdAt: '2026-12-11T00:00:00Z',
              },
            ],
            nextCursor: null,
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ items: [], nextCursor: 'cursor-1' }), { status: 200 }),
      );
    vi.stubGlobal('fetch', fetchMock);
    const wrapper = mount(AuditPage);
    await flushPromises();
    expect(wrapper.text()).toContain('a.one');

    const button = (label: string) =>
      wrapper.findAll('button').find((entry) => entry.text() === label)!;
    await button('下一页').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('a.two');
    expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain('cursor=cursor-1');

    await button('上一页').trigger('click');
    await flushPromises();
    expect(String(fetchMock.mock.calls.at(-1)?.[0])).not.toContain('cursor=');
    wrapper.unmount();
  });

  it('shows empty and error states', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 }),
        ),
    );
    const empty = mount(AuditPage);
    await flushPromises();
    expect(empty.text()).toContain('暂无审计记录');
    empty.unmount();

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ error: { code: 'FORBIDDEN', message: '仅平台管理员可查' } }),
            { status: 403 },
          ),
        ),
    );
    const denied = mount(AuditPage);
    await flushPromises();
    expect(denied.text()).toContain('仅平台管理员可查');
    denied.unmount();
  });
});
