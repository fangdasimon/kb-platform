import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { setSessionForTest } from '../auth/session';
import KbListView from './KbListView.vue';

function mountView(options: Parameters<typeof mount>[1] = {}) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/documents', name: 'documents', component: { template: '<div />' } },
    ],
  });
  return mount(KbListView, { ...options, global: { plugins: [router] } });
}

const KB = {
  id: 'kb-1',
  name: '部门制度库',
  ownerDeptId: 'dept-1',
  ownerDeptPath: '/company/hr',
  defaultPermission: 'read',
  classification: 1,
  aclGroupIds: ['group-1'],
  effectiveAclGroupIds: ['group-1', 'group-2'],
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
    if (path === '/admin/kbs' || path === '/admin/kbs/kb-1') {
      return Promise.resolve(new Response(JSON.stringify(KB), { status: 200 }));
    }
    if (path.startsWith('/admin/acl-groups')) {
      return Promise.resolve(
        new Response(
          JSON.stringify([
            { id: 'group-1', name: 'HR 组', type: 'dept_subtree', classification: 1 },
            { id: 'group-2', name: 'HR 子树', type: 'dept_subtree', classification: 1 },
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
  document.body.innerHTML = '';
});

describe('KbListView', () => {
  it('loads managed KBs and opens the create dialog', async () => {
    mockApi();
    const host = document.createElement('div');
    document.body.appendChild(host);
    setSessionForTest({
      employeeId: 'admin-1',
      name: 'Admin',
      roles: { platformAdmin: true, knowledgeAdmin: false },
      directDepartments: [],
      csrfToken: 'csrf-1',
    });
    const wrapper = mountView({ attachTo: host });
    await flushPromises();

    expect(wrapper.text()).toContain('部门制度库');
    expect(wrapper.text()).toContain('/company/hr');
    expect(wrapper.text()).toContain('1 个例外');
    expect(wrapper.text()).toContain('HR 组、HR 子树');
    expect(wrapper.find('a.table-link').attributes('href')).toContain('/documents?kb=kb-1');

    await wrapper
      .findAll('button')
      .find((button) => button.text() === '新建知识库')!
      .trigger('click');
    await flushPromises();

    expect(document.body.textContent).toContain('新建知识库');
    expect(document.body.textContent).toContain('所属部门');
    wrapper.unmount();
  });
  it('validates the name before writing', async () => {
    const fetchMock = mockApi();
    const host = document.createElement('div');
    document.body.appendChild(host);
    setSessionForTest({
      employeeId: 'admin-1',
      name: 'Admin',
      roles: { platformAdmin: true, knowledgeAdmin: false },
      directDepartments: [],
      csrfToken: 'csrf-1',
    });
    const wrapper = mountView({ attachTo: host });
    await flushPromises();

    await wrapper
      .findAll('button')
      .find((button) => button.text().includes('新建知识库'))!
      .trigger('click');
    await flushPromises();
    const saveButton = [...document.body.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('保存'),
    );
    expect(saveButton).toBeDefined();
    saveButton!.click();
    await flushPromises();

    expect(document.body.textContent).toContain('请填写知识库名称');
    const postCalls = fetchMock.mock.calls.filter(
      ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
    );
    expect(postCalls).toHaveLength(0);
    wrapper.unmount();
    host.remove();
  });

  it('renders an API error envelope when the list cannot load', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 'FORBIDDEN', message: '没有管理权限' } }), {
          status: 403,
        }),
      ),
    );
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.text()).toContain('没有管理权限');
    expect(wrapper.text()).toContain('重试');
    wrapper.unmount();
  });

  it('prefills the edit form and sends the CSRF token on PATCH', async () => {
    const fetchMock = mockApi();
    const host = document.createElement('div');
    document.body.appendChild(host);
    setSessionForTest({
      employeeId: 'admin-1',
      name: 'Admin',
      roles: { platformAdmin: true, knowledgeAdmin: false },
      directDepartments: [],
      csrfToken: 'csrf-1',
    });
    const wrapper = mountView({ attachTo: host });
    await flushPromises();

    await wrapper
      .findAll('button')
      .find((button) => button.attributes('aria-label')?.includes('部门制度库'))!
      .trigger('click');
    await flushPromises();
    expect(document.body.textContent).toContain('HR 组、HR 子树');

    const saveButton = [...document.body.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('保存'),
    );
    saveButton!.click();
    await flushPromises();

    const patch = fetchMock.mock.calls.find(
      ([path, init]) => path === '/admin/kbs/kb-1' && (init as RequestInit).method === 'PATCH',
    );
    expect(patch).toBeDefined();
    const headers = (patch![1] as RequestInit).headers as Record<string, string>;
    expect(headers['x-csrf-token']).toBe('csrf-1');
    expect(JSON.parse(String((patch![1] as RequestInit).body))).toMatchObject({
      name: '部门制度库',
      aclGroupIds: ['group-1'],
    });
    wrapper.unmount();
    host.remove();
  });
});
