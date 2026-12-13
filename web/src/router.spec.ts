import { describe, expect, it } from 'vitest';
import { createMemoryHistory } from 'vue-router';

import { setSessionForTest, type AuthMe } from './auth/session';
import { createAppRouter } from './router';

const ADMIN: AuthMe = {
  employeeId: 'employee-1',
  name: 'Admin',
  roles: { platformAdmin: true, knowledgeAdmin: false },
  directDepartments: [],
  csrfToken: 'csrf-1',
};

describe('router auth guard', () => {
  it('redirects unauthenticated users to login with a return path', async () => {
    setSessionForTest(null);
    const router = createAppRouter(createMemoryHistory());
    await router.push('/kbs');
    await router.isReady();
    expect(router.currentRoute.value.name).toBe('login');
    expect(router.currentRoute.value.query.redirect).toBe('/kbs');
  });

  it('allows an authenticated admin into protected pages', async () => {
    setSessionForTest(ADMIN);
    const router = createAppRouter(createMemoryHistory());
    await router.push('/kbs');
    await router.isReady();
    expect(router.currentRoute.value.name).toBe('kbs');
  });

  it('redirects the root route to chat', async () => {
    setSessionForTest(ADMIN);
    const router = createAppRouter(createMemoryHistory());
    await router.push('/');
    await router.isReady();
    expect(router.currentRoute.value.name).toBe('chat');
  });

  it('lets an employee without an admin role use chat', async () => {
    setSessionForTest({ ...ADMIN, roles: { platformAdmin: false, knowledgeAdmin: false } });
    const router = createAppRouter(createMemoryHistory());
    await router.push('/chat');
    await router.isReady();
    expect(router.currentRoute.value.name).toBe('chat');
  });

  it('sends an authenticated employee without an admin role to forbidden', async () => {
    setSessionForTest({ ...ADMIN, roles: { platformAdmin: false, knowledgeAdmin: false } });
    const router = createAppRouter(createMemoryHistory());
    await router.push('/kbs');
    await router.isReady();
    expect(router.currentRoute.value.name).toBe('forbidden');
  });

  it('allows a knowledge admin into protected pages', async () => {
    setSessionForTest({ ...ADMIN, roles: { platformAdmin: false, knowledgeAdmin: true } });
    const router = createAppRouter(createMemoryHistory());
    await router.push('/kbs');
    await router.isReady();
    expect(router.currentRoute.value.name).toBe('kbs');
  });

  it('restricts audit routes to platform admins', async () => {
    setSessionForTest({ ...ADMIN, roles: { platformAdmin: false, knowledgeAdmin: true } });
    const knowledgeRouter = createAppRouter(createMemoryHistory());
    await knowledgeRouter.push('/audit');
    await knowledgeRouter.isReady();
    expect(knowledgeRouter.currentRoute.value.name).toBe('forbidden');

    setSessionForTest(ADMIN);
    const platformRouter = createAppRouter(createMemoryHistory());
    await platformRouter.push('/audit');
    await platformRouter.isReady();
    expect(platformRouter.currentRoute.value.name).toBe('audit');
  });

  it('allows a knowledge admin into permission preview', async () => {
    setSessionForTest({ ...ADMIN, roles: { platformAdmin: false, knowledgeAdmin: true } });
    const router = createAppRouter(createMemoryHistory());
    await router.push('/preview');
    await router.isReady();
    expect(router.currentRoute.value.name).toBe('preview');
  });

  it('keeps public login and 404 routes accessible', async () => {
    setSessionForTest(null);
    const router = createAppRouter(createMemoryHistory());
    await router.push('/login');
    expect(router.currentRoute.value.name).toBe('login');
    await router.push('/missing-page');
    expect(router.currentRoute.value.name).toBe('not-found');
  });
});
