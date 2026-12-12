import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory } from 'vue-router';

import { createAppRouter } from '../router';
import LoginPage from './LoginPage.vue';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('LoginPage', () => {
  it('submits the dev union id and redirects to a safe internal path', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          employeeId: 'employee-1',
          name: 'Admin',
          roles: { platformAdmin: true, knowledgeAdmin: false },
          directDepartments: [],
          csrfToken: 'csrf-1',
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const router = createAppRouter(createMemoryHistory());
    await router.push('/login?redirect=/kbs');
    await router.isReady();

    const wrapper = mount(LoginPage, { global: { plugins: [router] } });
    await wrapper.find('#union-id').setValue('mock-001');
    const button = wrapper.find('form button[type="submit"]');
    expect(button.exists()).toBe(true);
    // happy-dom does not implement implicit form submission from a button
    // click; the button is a native submit control and the form handler is
    // what production browsers invoke.
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/kbs'));

    expect(fetchMock).toHaveBeenCalledWith(
      '/auth/dev-login',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(router.currentRoute.value.path).toBe('/kbs');
  });
});
