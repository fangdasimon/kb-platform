import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { createMemoryHistory } from 'vue-router';

import App from './App.vue';
import { setSessionForTest, type AuthMe } from './auth/session';
import { createAppRouter } from './router';

const ADMIN: AuthMe = {
  employeeId: 'employee-1',
  name: 'Admin User',
  roles: { platformAdmin: true, knowledgeAdmin: false },
  directDepartments: [],
  csrfToken: 'csrf-1',
};

describe('admin shell', () => {
  it('renders the shell, navigation and signed-in user', async () => {
    setSessionForTest(ADMIN);
    const router = createAppRouter(createMemoryHistory());
    await router.push('/');
    await router.isReady();

    const wrapper = mount(App, { global: { plugins: [router] } });
    await flushPromises();

    expect(wrapper.text()).toContain('企业知识助手 · 管理端');
    expect(wrapper.text()).toContain('知识库');
    expect(wrapper.text()).toContain('Admin User');
    expect(wrapper.text()).toContain('欢迎，Admin User');
  });
});
