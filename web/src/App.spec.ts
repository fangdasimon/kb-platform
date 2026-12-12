import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import App from './App.vue';
import { router } from './router';

describe('admin shell', () => {
  it('renders the shell and home placeholder', async () => {
    await router.push('/');
    await router.isReady();

    const wrapper = mount(App, {
      global: {
        plugins: [router],
      },
    });
    await flushPromises();

    expect(wrapper.text()).toContain('企业知识助手 · 管理端');
    expect(wrapper.text()).toContain('管理端脚手架已就绪');
  });
});
