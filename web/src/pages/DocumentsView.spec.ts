import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { setSessionForTest } from '../auth/session';
import DocumentsView from './DocumentsView.vue';

async function mountView(options: Parameters<typeof mount>[1] = {}, initialPath = '/') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/documents', component: { template: '<div />' } },
    ],
  });
  await router.push(initialPath);
  await router.isReady();
  return mount(DocumentsView, { ...options, global: { plugins: [router] } });
}

const KB = {
  id: 'kb-1',
  name: '部门制度库',
  ownerDeptId: 'dept-1',
  ownerDeptPath: '/company/hr',
  defaultPermission: 'read',
  classification: 1,
  aclGroupIds: [],
  effectiveAclGroupIds: ['group-2'],
  createdAt: '2026-12-12T00:00:00Z',
  updatedAt: '2026-12-12T00:00:00Z',
};
const DOC = {
  id: 'doc-1',
  title: '年假制度.pdf',
  status: 'completed',
  progress: 100,
  classification: 1,
  aclGroupIds: ['group-1'],
  errorCode: null,
  createdAt: '2026-12-12T00:00:00Z',
  updatedAt: '2026-12-12T00:00:00Z',
};

function mockApi(status = 'completed'): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn((path: string, init?: RequestInit) => {
    if (path === '/admin/kbs?scope=managed') {
      return Promise.resolve(new Response(JSON.stringify([KB]), { status: 200 }));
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
    if (path.startsWith('/admin/kbs/kb-1/documents')) {
      return Promise.resolve(
        new Response(JSON.stringify({ data: [{ ...DOC, status }], nextCursor: null }), {
          status: 200,
        }),
      );
    }
    if (path === '/admin/documents/doc-1/acl' && init?.method === 'PATCH') {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            documentId: 'doc-1',
            kbId: 'kb-1',
            title: DOC.title,
            classification: 1,
            aclGroupIds: ['group-1'],
            kbEffectiveAclGroupIds: ['group-2'],
            updatedAt: DOC.updatedAt,
          }),
          { status: 200 },
        ),
      );
    }
    if (path === '/documents' && init?.method === 'POST') {
      return Promise.resolve(
        new Response(JSON.stringify({ documentId: 'doc-2', taskId: 'task-2' }), { status: 200 }),
      );
    }
    if (path === '/admin/documents/doc-1/acl') {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            documentId: 'doc-1',
            kbId: 'kb-1',
            title: DOC.title,
            classification: 1,
            aclGroupIds: ['group-1'],
            kbEffectiveAclGroupIds: ['group-2'],
            updatedAt: DOC.updatedAt,
          }),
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

describe('DocumentsView', () => {
  it('loads the first KB documents and opens the document ACL dialog', async () => {
    mockApi();
    setSessionForTest({
      employeeId: 'admin-1',
      name: 'Admin',
      roles: { platformAdmin: true, knowledgeAdmin: false },
      directDepartments: [],
      csrfToken: 'csrf-1',
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const wrapper = await mountView({ attachTo: host });
    await flushPromises();

    expect(wrapper.text()).toContain('年假制度.pdf');
    expect(wrapper.text()).toContain('已完成');
    expect(wrapper.text()).toContain('已配置 1 组');

    await wrapper
      .findAll('button')
      .find((button) => button.attributes('aria-label')?.includes('年假制度.pdf'))!
      .trigger('click');
    await flushPromises();
    expect(document.body.textContent).toContain('文档 ACL · 年假制度.pdf');
    expect(document.body.textContent).toContain('当前文档 ACL：HR 组');
    wrapper.unmount();
    host.remove();
  });
  it('polls active documents and stops after unmount', async () => {
    vi.useFakeTimers();
    const fetchMock = mockApi('pending');
    setSessionForTest({
      employeeId: 'admin-1',
      name: 'Admin',
      roles: { platformAdmin: true, knowledgeAdmin: false },
      directDepartments: [],
      csrfToken: 'csrf-1',
    });
    const wrapper = await mountView();
    await flushPromises();
    const documentCalls = () =>
      fetchMock.mock.calls.filter(([path]) => String(path).includes('/documents?')).length;
    expect(documentCalls()).toBe(1);

    await vi.advanceTimersByTimeAsync(3_000);
    await flushPromises();
    expect(documentCalls()).toBe(2);

    wrapper.unmount();
    await vi.advanceTimersByTimeAsync(6_000);
    expect(documentCalls()).toBe(2);
    vi.useRealTimers();
  });

  it('saves the document ACL with CSRF and refreshes the list', async () => {
    const fetchMock = mockApi();
    setSessionForTest({
      employeeId: 'admin-1',
      name: 'Admin',
      roles: { platformAdmin: true, knowledgeAdmin: false },
      directDepartments: [],
      csrfToken: 'csrf-1',
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const wrapper = await mountView({ attachTo: host });
    await flushPromises();

    await wrapper
      .findAll('button')
      .find((button) => button.attributes('aria-label')?.includes('年假制度.pdf'))!
      .trigger('click');
    await flushPromises();
    const saveButton = [...document.body.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('保存'),
    );
    expect(saveButton).toBeDefined();
    saveButton!.click();
    await flushPromises();

    const patch = fetchMock.mock.calls.find(
      ([path, init]) =>
        path === '/admin/documents/doc-1/acl' && (init as RequestInit).method === 'PATCH',
    );
    expect(patch).toBeDefined();
    expect(((patch![1] as RequestInit).headers as Record<string, string>)['x-csrf-token']).toBe(
      'csrf-1',
    );
    expect(JSON.parse(String((patch![1] as RequestInit).body))).toEqual({
      aclGroupIds: ['group-1'],
    });
    expect(
      fetchMock.mock.calls.filter(([path]) => String(path).includes('/documents?')).length,
    ).toBeGreaterThanOrEqual(2);
    wrapper.unmount();
    host.remove();
  });

  it('rejects unsupported file types before upload', async () => {
    const fetchMock = mockApi();
    setSessionForTest({
      employeeId: 'admin-1',
      name: 'Admin',
      roles: { platformAdmin: true, knowledgeAdmin: false },
      directDepartments: [],
      csrfToken: 'csrf-1',
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const wrapper = await mountView({ attachTo: host });
    await flushPromises();
    await wrapper
      .findAll('button')
      .find((button) => button.text() === '上传文档')!
      .trigger('click');
    await flushPromises();

    const input = document.body.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', {
      value: [new File(['x'], '恶意.exe', { type: 'application/octet-stream' })],
    });
    input.dispatchEvent(new Event('change'));
    await flushPromises();

    expect(document.body.textContent).toContain('仅支持 PDF / Markdown / TXT / DOCX');
    expect(fetchMock.mock.calls.filter(([path]) => path === '/documents')).toHaveLength(0);
    wrapper.unmount();
    host.remove();
  });

  it('selects the knowledge base from the ?kb= query', async () => {
    const second = { ...KB, id: 'kb-2', name: '第二知识库' };
    const fetchMock = vi.fn((path: string) => {
      if (path === '/admin/kbs?scope=managed') {
        return Promise.resolve(new Response(JSON.stringify([second, KB]), { status: 200 }));
      }
      if (path.startsWith('/admin/acl-groups')) {
        return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
      }
      if (path.startsWith('/admin/kbs/kb-1/documents')) {
        return Promise.resolve(
          new Response(JSON.stringify({ data: [], nextCursor: null }), { status: 200 }),
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });
    vi.stubGlobal('fetch', fetchMock);
    setSessionForTest({
      employeeId: 'admin-1',
      name: 'Admin',
      roles: { platformAdmin: true, knowledgeAdmin: false },
      directDepartments: [],
      csrfToken: 'csrf-1',
    });
    const wrapper = await mountView({}, '/documents?kb=kb-1');
    await flushPromises();

    const documentPaths = fetchMock.mock.calls.map(([path]) => String(path));
    expect(documentPaths.some((path) => path.startsWith('/admin/kbs/kb-1/documents'))).toBe(true);
    expect(documentPaths.some((path) => path.startsWith('/admin/kbs/kb-2/documents'))).toBe(false);
    wrapper.unmount();
  });

  it('uploads a file with CSRF and KB headers then refreshes', async () => {
    const fetchMock = mockApi();
    setSessionForTest({
      employeeId: 'admin-1',
      name: 'Admin',
      roles: { platformAdmin: true, knowledgeAdmin: false },
      directDepartments: [],
      csrfToken: 'csrf-1',
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const wrapper = await mountView({ attachTo: host });
    await flushPromises();

    await wrapper
      .findAll('button')
      .find((button) => button.text() === '上传文档')!
      .trigger('click');
    await flushPromises();
    const input = document.body.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['年假制度'], '年假.pdf', { type: 'application/pdf' });
    Object.defineProperty(input, 'files', { value: [file] });
    input.dispatchEvent(new Event('change'));
    await flushPromises();

    const uploadButton = [...document.body.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === '上传',
    );
    uploadButton!.click();
    await flushPromises();

    const post = fetchMock.mock.calls.find(
      ([path, init]) => path === '/documents' && (init as RequestInit).method === 'POST',
    );
    expect(post).toBeDefined();
    const headers = (post![1] as RequestInit).headers as Record<string, string>;
    expect(headers['x-kb-id']).toBe('kb-1');
    expect(headers['x-csrf-token']).toBe('csrf-1');
    expect(
      fetchMock.mock.calls.filter(([path]) => String(path).includes('/documents?')).length,
    ).toBeGreaterThanOrEqual(2);
    wrapper.unmount();
    host.remove();
  });
  it('ignores a stale ACL response when switching to another document', async () => {
    let resolveA: ((response: Response) => void) | undefined;
    const docA = { ...DOC, id: 'doc-A', title: '制度 A', aclGroupIds: ['group-1'] };
    const docB = { ...DOC, id: 'doc-B', title: '制度 B', aclGroupIds: ['group-2'] };
    const acl = (id: string, title: string, groups: string[]) =>
      new Response(
        JSON.stringify({
          documentId: id,
          kbId: 'kb-1',
          title,
          classification: 1,
          aclGroupIds: groups,
          kbEffectiveAclGroupIds: ['group-2'],
          updatedAt: DOC.updatedAt,
        }),
        { status: 200 },
      );
    const fetchMock = vi.fn((path: string, init?: RequestInit) => {
      if (path === '/admin/kbs?scope=managed') {
        return Promise.resolve(new Response(JSON.stringify([KB]), { status: 200 }));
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
      if (path.startsWith('/admin/kbs/kb-1/documents')) {
        return Promise.resolve(
          new Response(JSON.stringify({ data: [docA, docB], nextCursor: null }), { status: 200 }),
        );
      }
      if (path === '/admin/documents/doc-A/acl') {
        return new Promise<Response>((resolve) => {
          resolveA = resolve;
        });
      }
      if (path === '/admin/documents/doc-B/acl') {
        return Promise.resolve(acl('doc-B', '制度 B', ['group-2']));
      }
      if (path === '/admin/documents/doc-B/acl' && init?.method === 'PATCH') {
        return Promise.resolve(acl('doc-B', '制度 B', ['group-2']));
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });
    vi.stubGlobal('fetch', fetchMock);
    setSessionForTest({
      employeeId: 'admin-1',
      name: 'Admin',
      roles: { platformAdmin: true, knowledgeAdmin: false },
      directDepartments: [],
      csrfToken: 'csrf-1',
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const wrapper = await mountView({ attachTo: host });
    await flushPromises();

    const buttonFor = (title: string) =>
      wrapper.findAll('button').find((button) => button.attributes('aria-label')?.includes(title))!;
    await buttonFor('制度 A').trigger('click');
    await buttonFor('制度 B').trigger('click');
    await flushPromises();
    resolveA?.(acl('doc-A', '制度 A', ['group-1']));
    await flushPromises();

    expect(document.body.textContent).toContain('文档 ACL · 制度 B');
    const saveButton = [...document.body.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('保存'),
    );
    saveButton!.click();
    await flushPromises();
    const patch = fetchMock.mock.calls.find(
      ([path, init]) =>
        path === '/admin/documents/doc-B/acl' && (init as RequestInit).method === 'PATCH',
    );
    expect(patch).toBeDefined();
    expect(JSON.parse(String((patch![1] as RequestInit).body))).toEqual({
      aclGroupIds: ['group-2'],
    });
    wrapper.unmount();
    host.remove();
  });
  it('renders a page-level error envelope', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 'FORBIDDEN', message: '没有管理权限' } }), {
          status: 403,
        }),
      ),
    );
    const wrapper = await mountView();
    await flushPromises();
    expect(wrapper.text()).toContain('没有管理权限');
    expect(wrapper.text()).toContain('重试');
    wrapper.unmount();
  });

  it('shows the failure code for failed documents', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((path: string) => {
        if (path === '/admin/kbs?scope=managed') {
          return Promise.resolve(new Response(JSON.stringify([KB]), { status: 200 }));
        }
        if (path.startsWith('/admin/acl-groups')) {
          return Promise.resolve(new Response('[]', { status: 200 }));
        }
        if (path.startsWith('/admin/kbs/kb-1/documents')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                data: [{ ...DOC, status: 'failed', errorCode: 'PARSE_FAILED' }],
                nextCursor: null,
              }),
              { status: 200 },
            ),
          );
        }
        return Promise.resolve(new Response('{}', { status: 404 }));
      }),
    );
    const wrapper = await mountView();
    await flushPromises();
    expect(wrapper.text()).toContain('PARSE_FAILED');
    wrapper.unmount();
  });

  it('blocks saving an empty document ACL', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((path: string, init?: RequestInit) => {
        if (path === '/admin/kbs?scope=managed') {
          return Promise.resolve(new Response(JSON.stringify([KB]), { status: 200 }));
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
        if (path.startsWith('/admin/kbs/kb-1/documents')) {
          return Promise.resolve(
            new Response(JSON.stringify({ data: [DOC], nextCursor: null }), { status: 200 }),
          );
        }
        if (path === '/admin/documents/doc-1/acl' && !init?.method) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                documentId: 'doc-1',
                kbId: 'kb-1',
                title: DOC.title,
                classification: 1,
                aclGroupIds: [],
                kbEffectiveAclGroupIds: ['group-1'],
                updatedAt: DOC.updatedAt,
              }),
              { status: 200 },
            ),
          );
        }
        if (path === '/admin/documents/doc-1/acl' && init?.method === 'PATCH') {
          return Promise.resolve(new Response('{}', { status: 200 }));
        }
        return Promise.resolve(new Response('{}', { status: 404 }));
      }),
    );
    const host = document.createElement('div');
    document.body.appendChild(host);
    const wrapper = await mountView({ attachTo: host });
    await flushPromises();
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;

    await wrapper
      .findAll('button')
      .find((button) => button.attributes('aria-label')?.includes(DOC.title))!
      .trigger('click');
    await flushPromises();
    const saveButton = [...document.body.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('保存'),
    );
    saveButton!.click();
    await flushPromises();

    expect(document.body.textContent).toContain('文档 ACL 至少需要一个组');
    expect(
      fetchMock.mock.calls.filter(([, init]) => (init as RequestInit)?.method === 'PATCH'),
    ).toHaveLength(0);
    wrapper.unmount();
    host.remove();
  });
});
