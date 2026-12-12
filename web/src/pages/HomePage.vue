<script setup lang="ts">
import { Alert as TAlert, Space as TSpace, Tag as TTag } from 'tdesign-vue-next';
</script>

<template>
  <section class="page">
    <h1>管理端脚手架已就绪</h1>
    <p>
      P6 / T-049：Vue 3 + TDesign，Vite 构建，由 Nest 在同一域名下托管。登录、知识库、文档与 ACL
      管理将在后续任务接入。
    </p>
    <t-space size="small">
      <t-tag theme="primary" variant="light">T-049</t-tag>
      <t-tag variant="outline">Vue 3 + TDesign</t-tag>
    </t-space>
    <t-alert
      class="home-alert"
      theme="info"
      title="当前为脚手架页面"
      message="认证与管理 API 将在 T-050 ~ T-056 接入；此页面仅用于验证构建与同源托管。"
    />
  </section>
</template>
