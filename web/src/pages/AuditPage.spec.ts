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
});
