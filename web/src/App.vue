<script setup lang="ts"></script>

<template>
  <a class="skip-link" href="#main-content">跳到主内容</a>
  <div class="app-shell">
    <header class="app-header">
      <span class="app-brand">企业知识助手 · 管理端</span>
      <nav class="app-nav" aria-label="主导航">
        <RouterLink to="/">概览</RouterLink>
        <RouterLink to="/kbs">知识库</RouterLink>
      </nav>
    </header>
    <main id="main-content" class="app-content">
      <RouterView />
    </main>
  </div>
</template>
