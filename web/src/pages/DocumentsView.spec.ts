import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { setSessionForTest } from '../auth/session';
import DocumentsView from './DocumentsView.vue';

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

function mockApi(): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn((path: string) => {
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
        new Response(JSON.stringify({ data: [DOC], nextCursor: null }), { status: 200 }),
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
    const wrapper = mount(DocumentsView, { attachTo: host });
    await flushPromises();

    expect(wrapper.text()).toContain('年假制度.pdf');
    expect(wrapper.text()).toContain('已完成');
    expect(wrapper.text()).toContain('1 个例外');

    await wrapper
      .findAll('button')
      .find((button) => button.attributes('aria-label')?.includes('年假制度.pdf'))!
      .trigger('click');
    await flushPromises();
    expect(document.body.textContent).toContain('文档 ACL · 年假制度.pdf');
    expect(document.body.textContent).toContain('有效 ACL：HR 组');
    wrapper.unmount();
    host.remove();
  });
});
