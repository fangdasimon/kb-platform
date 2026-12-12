<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';

import { useAuth } from './auth/session';

const router = useRouter();
const { state, logout } = useAuth();
const user = computed(() => state.user);
const canManage = computed(() =>
  Boolean(state.user?.roles.platformAdmin || state.user?.roles.knowledgeAdmin),
);

async function signOut(): Promise<void> {
  await logout();
  await router.push({ name: 'login' });
}
</script>

<template>
  <a class="skip-link" href="#main-content">跳到主内容</a>
  <div class="app-shell">
    <header class="app-header">
      <RouterLink class="app-brand" to="/">企业知识助手 · 管理端</RouterLink>
      <nav v-if="canManage" class="app-nav" aria-label="主导航">
        <RouterLink to="/">概览</RouterLink>
        <RouterLink to="/kbs">知识库</RouterLink>
        <RouterLink to="/documents">文档</RouterLink>
        <RouterLink to="/preview">权限预览</RouterLink>
        <RouterLink v-if="user?.roles.platformAdmin" to="/audit">审计</RouterLink>
      </nav>
      <div v-if="user" class="app-account">
        <span class="app-user">{{ user.name }}</span>
        <button class="app-signout" type="button" @click="signOut">退出登录</button>
      </div>
    </header>
    <main id="main-content" class="app-content" tabindex="-1">
      <RouterView />
    </main>
  </div>
</template>
