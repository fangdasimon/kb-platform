import { createApp } from 'vue';

import 'tdesign-vue-next/es/style/index.css';

import App from './App.vue';
import { setUnauthorizedHandler } from './api/client';
import { clearSession } from './auth/session';
import { router } from './router';
import './styles.css';

setUnauthorizedHandler(() => {
  clearSession();
  const current = router.currentRoute.value;
  if (current.name !== 'login') {
    void router.replace({
      name: 'login',
      query: { redirect: current.fullPath, expired: '1' },
    });
  }
});

createApp(App).use(router).mount('#app');
