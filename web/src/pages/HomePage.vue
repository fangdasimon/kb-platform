<script setup lang="ts">
import { Alert as TAlert, Space as TSpace, Tag as TTag } from 'tdesign-vue-next';
import { computed } from 'vue';

import { useAuth } from '../auth/session';

const { state } = useAuth();
const user = computed(() => state.user);
const roleLabel = computed(() => {
  if (user.value?.roles.platformAdmin) {
    return '平台管理员';
  }
  if (user.value?.roles.knowledgeAdmin) {
    return '知识管理员';
  }
  return '无管理角色';
});
</script>

<template>
  <section class="page">
    <h1>欢迎，{{ user?.name ?? '管理员' }}</h1>
    <p>
      管理端正在按阶段接入：知识库、文档与文档
      ACL、权限预览、审计日志。当前登录身份与后续页面共用同一 服务端会话与 CSRF 保护。
    </p>
    <TSpace size="small">
      <TTag theme="primary" variant="light">{{ roleLabel }}</TTag>
      <TTag variant="outline">P6 · v1.1 管理端</TTag>
    </TSpace>
    <TAlert
      class="home-alert"
      theme="info"
      title="页面逐步接入"
      message="T-054 知识库、T-055 文档与 ACL、T-056 权限预览与审计日志。"
    />
  </section>
</template>
