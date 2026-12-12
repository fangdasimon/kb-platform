<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';

import { useAuth } from './auth/session';

const router = useRouter();
const { state, logout } = useAuth();
const user = computed(() => state.user);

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
      <nav v-if="user" class="app-nav" aria-label="主导航">
        <RouterLink to="/">概览</RouterLink>
        <RouterLink to="/kbs">知识库</RouterLink>
        <button class="app-signout" type="button" @click="signOut">退出登录</button>
      </nav>
      <span v-if="user" class="app-user">{{ user.name }}</span>
    </header>
    <main id="main-content" class="app-content">
      <RouterView />
    </main>
  </div>
</template>
