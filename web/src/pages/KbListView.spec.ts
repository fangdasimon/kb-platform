import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import KbListView from './KbListView.vue';

const KB = {
  id: 'kb-1',
  name: '部门制度库',
  ownerDeptId: 'dept-1',
  ownerDeptPath: '/company/hr',
  defaultPermission: 'read',
  classification: 1,
  aclGroupIds: ['group-1'],
  effectiveAclGroupIds: ['group-1'],
  createdAt: '2026-12-12T00:00:00Z',
  updatedAt: '2026-12-12T00:00:00Z',
};

function mockApi(): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn((path: string) => {
    if (path === '/admin/kbs?scope=managed') {
      return Promise.resolve(new Response(JSON.stringify([KB]), { status: 200 }));
    }
    if (path === '/admin/departments') {
      return Promise.resolve(
        new Response(
          JSON.stringify([
            { id: 'dept-1', parentId: null, name: '人力资源部', path: '/company/hr' },
          ]),
          { status: 200 },
        ),
      );
    }
    if (path.startsWith('/admin/acl-groups')) {
      return Promise.resolve(
        new Response(
          JSON.stringify([
            { id: 'group-1', name: 'HR 组', type: 'dept_subtree', classification: 1 },
          ]),
          { status: 200 },
        ),
      );
    }
    return Promise.resolve(new Response('{}', { status: 404 }));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('KbListView', () => {
  it('loads managed KBs and opens the create dialog', async () => {
    mockApi();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const wrapper = mount(KbListView, { attachTo: host });
    await flushPromises();

    expect(wrapper.text()).toContain('部门制度库');
    expect(wrapper.text()).toContain('/company/hr');
    expect(wrapper.text()).toContain('1 个例外');

    await wrapper
      .findAll('button')
      .find((button) => button.text() === '新建知识库')!
      .trigger('click');
    await flushPromises();

    expect(document.body.textContent).toContain('新建知识库');
    expect(document.body.textContent).toContain('所属部门');
    wrapper.unmount();
  });
});
