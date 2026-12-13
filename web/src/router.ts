import { createRouter, createWebHistory, type Router, type RouterHistory } from 'vue-router';

import { useAuth } from './auth/session';

export function createAppRouter(
  history: RouterHistory = createWebHistory(import.meta.env.BASE_URL),
): Router {
  const router = createRouter({
    history,
    routes: [
      {
        path: '/login',
        name: 'login',
        component: () => import('./pages/LoginPage.vue'),
        meta: { public: true },
      },
      {
        path: '/forbidden',
        name: 'forbidden',
        component: () => import('./pages/ForbiddenPage.vue'),
        meta: { public: true },
      },
      { path: '/', redirect: '/chat' },
      {
        path: '/chat',
        name: 'chat',
        component: () => import('./pages/ChatPage.vue'),
        meta: { title: '问答' },
      },
      {
        path: '/kbs',
        name: 'kbs',
        component: () => import('./pages/KbListView.vue'),
        meta: { title: '知识库', admin: true },
      },
      {
        path: '/documents',
        name: 'documents',
        component: () => import('./pages/DocumentsView.vue'),
        meta: { title: '文档', admin: true },
      },
      {
        path: '/preview',
        name: 'preview',
        component: () => import('./pages/PreviewPage.vue'),
        meta: { title: '权限预览', admin: true },
      },
      {
        path: '/audit',
        name: 'audit',
        component: () => import('./pages/AuditPage.vue'),
        meta: { title: '审计日志', admin: true, platformAdmin: true },
      },
      {
        path: '/:pathMatch(.*)*',
        name: 'not-found',
        component: () => import('./pages/NotFoundPage.vue'),
        meta: { public: true },
      },
    ],
  });

  router.beforeEach(async (to) => {
    if (to.meta.public === true) {
      return true;
    }
    const { state, loadMe } = useAuth();
    if (!state.user) {
      try {
        await loadMe();
      } catch {
        return { name: 'login', query: { redirect: to.fullPath } };
      }
    }
    if (!state.user) {
      return { name: 'login', query: { redirect: to.fullPath } };
    }
    const canManage = state.user.roles.platformAdmin || state.user.roles.knowledgeAdmin;
    if (to.meta.admin === true && !canManage) {
      return { name: 'forbidden' };
    }
    if (to.meta.platformAdmin === true && !state.user.roles.platformAdmin) {
      return { name: 'forbidden' };
    }
    return true;
  });

  return router;
}

export const router = createAppRouter();
