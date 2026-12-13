<script setup lang="ts">
import { useRouter } from 'vue-router';

import { useAuth } from '../auth/session';

const router = useRouter();
const { logout } = useAuth();

async function signOut(): Promise<void> {
  await logout();
  await router.push({ name: 'login' });
}
</script>

<template>
  <section class="page">
    <h1>无管理权限</h1>
    <p>当前账号不是平台管理员或部门知识管理员，无法进入管理端。</p>
    <p>请退出登录后，使用有管理权限的账号重新登录。</p>
    <div class="forbidden-actions">
      <RouterLink class="table-link" to="/chat">返回问答</RouterLink>
      <button class="dev-submit" type="button" @click="signOut">退出登录</button>
    </div>
  </section>
</template>
