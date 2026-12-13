import { afterEach, describe, expect, it, vi } from 'vitest';

import { setSessionForTest } from '../auth/session';
import { uploadDocument } from './admin';
import { setUnauthorizedHandler } from './client';

afterEach(() => {
  vi.unstubAllGlobals();
  setUnauthorizedHandler(null);
});

describe('uploadDocument', () => {
  it('sends the raw file with identity, classification and CSRF headers', async () => {
    setSessionForTest({
      employeeId: 'admin-1',
      name: 'Admin',
      roles: { platformAdmin: true, knowledgeAdmin: false },
      directDepartments: [],
      csrfToken: 'csrf-1',
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ documentId: 'doc-1', taskId: 'task-1' }), { status: 200 }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const file = new File(['年假制度'], '年假 制度.pdf', { type: 'application/pdf' });
    await uploadDocument({
      kbId: 'kb-1',
      file,
      title: '年假制度',
      classification: 2,
      aclGroupIds: ['group-1'],
    });

    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe('/documents');
    expect(init.body).toBe(file);
    const headers = init.headers as Record<string, string>;
    expect(headers['x-kb-id']).toBe('kb-1');
    expect(headers['x-file-name']).toBe(encodeURIComponent('年假 制度.pdf'));
    expect(headers['x-file-type']).toBe('pdf');
    expect(headers['x-classification']).toBe('2');
    expect(headers['x-acl-group-ids']).toBe('["group-1"]');
    expect(headers['x-csrf-token']).toBe('csrf-1');
  });

  it('rejects an oversized file before any network call', async () => {
    setSessionForTest({
      employeeId: 'admin-1',
      name: 'Admin',
      roles: { platformAdmin: true, knowledgeAdmin: false },
      directDepartments: [],
      csrfToken: 'csrf-1',
    });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const file = new File([new Uint8Array(50 * 1024 * 1024 + 1)], 'big.pdf', {
      type: 'application/pdf',
    });
    await expect(uploadDocument({ kbId: 'kb-1', file, classification: 1 })).rejects.toThrow(/50MB/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('notifies the app when the upload has no session', async () => {
    setSessionForTest({
      employeeId: 'admin-1',
      name: 'Admin',
      roles: { platformAdmin: true, knowledgeAdmin: false },
      directDepartments: [],
      csrfToken: 'csrf-1',
    });
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'expired' } }), {
          status: 401,
        }),
      ),
    );

    await expect(
      uploadDocument({
        kbId: 'kb-1',
        file: new File(['x'], 'a.md', { type: 'text/markdown' }),
        classification: 1,
      }),
    ).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('omits the ACL override header when inheriting', async () => {
    setSessionForTest({
      employeeId: 'admin-1',
      name: 'Admin',
      roles: { platformAdmin: true, knowledgeAdmin: false },
      directDepartments: [],
      csrfToken: 'csrf-1',
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ documentId: 'doc-1', taskId: 'task-1' }), { status: 200 }),
      );
    vi.stubGlobal('fetch', fetchMock);

    await uploadDocument({
      kbId: 'kb-1',
      file: new File(['x'], 'a.md', { type: 'text/markdown' }),
      classification: 1,
    });
    const headers = (fetchMock.mock.calls[0] as [string, RequestInit])[1].headers as Record<
      string,
      string
    >;
    expect(headers['x-acl-group-ids']).toBeUndefined();
  });
});
