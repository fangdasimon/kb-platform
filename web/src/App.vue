<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import { useAuth } from './auth/session';
import AppIcon from './components/AppIcon.vue';

const route = useRoute();
const router = useRouter();
const { state, logout } = useAuth();
const user = computed(() => state.user);
const authPage = computed(() => route.meta.public === true);
const canManage = computed(() =>
  Boolean(state.user?.roles.platformAdmin || state.user?.roles.knowledgeAdmin),
);
const navItems = computed(() => {
  const items = [{ to: '/chat', label: '问答', icon: 'chat' }];
  if (canManage.value) {
    items.push(
      { to: '/kbs', label: '知识库', icon: 'book' },
      { to: '/documents', label: '文档', icon: 'file' },
      { to: '/preview', label: '权限预览', icon: 'shield' },
    );
  }
  if (state.user?.roles.platformAdmin) {
    items.push({ to: '/audit', label: '审计', icon: 'audit' });
  }
  return items;
});
const currentTitle = computed(() => String(route.meta.title ?? '问答'));
const roleLabel = computed(() => {
  if (state.user?.roles.platformAdmin) {
    return '平台管理员';
  }
  if (state.user?.roles.knowledgeAdmin) {
    return '知识管理员';
  }
  return '员工';
});
const initial = computed(() => state.user?.name.trim().slice(0, 1) || '知');

async function signOut(): Promise<void> {
  await logout();
  await router.push({ name: 'login' });
}
</script>

<template>
  <a class="skip-link" href="#main-content">跳到主内容</a>
  <div v-if="authPage || !user" class="auth-shell">
    <main id="main-content" class="auth-content" tabindex="-1">
      <RouterView />
    </main>
  </div>
  <div v-else class="app-shell">
    <aside class="app-sidebar">
      <RouterLink class="app-brand" to="/chat" aria-label="企业知识助手首页">
        <span class="brand-logo">知</span>
        <span class="brand-text">企业知识助手</span>
      </RouterLink>
      <nav class="app-nav" aria-label="主导航">
        <RouterLink
          v-for="item in navItems"
          :key="item.to"
          :to="item.to"
          class="nav-item"
          :aria-label="item.label"
        >
          <AppIcon :name="item.icon" :size="20" />
          <span>{{ item.label }}</span>
        </RouterLink>
      </nav>
      <div class="sidebar-footer">
        <div class="user-chip">
          <span class="user-avatar">{{ initial }}</span>
          <div class="user-meta">
            <strong>{{ user.name }}</strong>
            <span>{{ roleLabel }}</span>
          </div>
        </div>
        <button class="signout-button" type="button" aria-label="退出登录" @click="signOut">
          <AppIcon name="logout" :size="18" />
        </button>
      </div>
    </aside>
    <div class="app-main">
      <header class="app-topbar">
        <div class="topbar-title">{{ currentTitle }}</div>
        <div class="topbar-meta">
          <AppIcon name="spark" :size="16" />
          <span>答案来自公司文档</span>
        </div>
      </header>
      <main id="main-content" class="app-content" tabindex="-1">
        <RouterView />
      </main>
    </div>
  </div>
</template>
