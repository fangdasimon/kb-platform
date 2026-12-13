<script setup lang="ts">
import { Alert as TAlert, Button as TButton, Card as TCard } from 'tdesign-vue-next';
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import { ApiError } from '../api/client';
import { sanitizeRedirect } from '../auth/redirect';
import { useAuth } from '../auth/session';

const route = useRoute();
const router = useRouter();
const { devLogin } = useAuth();

const unionId = ref('');
const busy = ref(false);
const error = ref<string | null>(null);
const devMode = import.meta.env.DEV || import.meta.env.VITE_AUTH_DEV_MODE === 'true';
const oauthError = computed(() =>
  route.query.error ? '飞书登录失败，请重试或联系管理员。' : null,
);
const expired = computed(() => route.query.expired === '1');

function redirectTarget(): string {
  const target = sanitizeRedirect(route.query.redirect, globalThis.location.origin);
  return target === '/' ? '/chat' : target;
}

async function submit(): Promise<void> {
  if (!unionId.value.trim()) {
    return;
  }
  busy.value = true;
  error.value = null;
  try {
    await devLogin(unionId.value.trim());
    await router.replace(redirectTarget());
  } catch (failure) {
    error.value = failure instanceof ApiError ? failure.message : '登录失败，请稍后重试';
  } finally {
    busy.value = false;
  }
}

function feishuLogin(): void {
  globalThis.location.assign('/auth/feishu/start');
}
</script>

<template>
  <section class="login-page">
    <TCard class="login-card">
      <div class="login-brand"><span class="login-logo">知</span><span>企业知识助手</span></div>
      <h1 class="login-title">登录后直接问制度</h1>
      <p class="login-intro">答案来自公司文档并带引用；有管理权限的账号还可维护知识库与文档。</p>
      <TAlert v-if="expired" theme="warning" message="登录已过期，请重新登录后继续。" />
      <TAlert v-if="oauthError" theme="error" :message="oauthError" />
      <div class="login-actions">
        <TButton theme="primary" size="large" block @click="feishuLogin">使用飞书登录</TButton>
      </div>
      <form v-if="devMode" class="dev-login" @submit.prevent="submit">
        <label for="union-id">本地开发 union id</label>
        <input
          id="union-id"
          v-model="unionId"
          class="dev-input"
          type="text"
          placeholder="例如 mock-001"
          autocomplete="username"
          required
        />
        <button class="dev-submit" type="submit" :disabled="busy || !unionId.trim()">
          {{ busy ? '登录中…' : '开发登录' }}
        </button>
      </form>
      <TAlert v-if="error" theme="error" :message="error" />
    </TCard>
  </section>
</template>
