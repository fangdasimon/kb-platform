<script setup lang="ts">
import { Alert as TAlert, Button as TButton, Card as TCard, Tag as TTag } from 'tdesign-vue-next';
import { reactive, ref } from 'vue';

import { getPermissionPreview, type PermissionPreview } from '../api/admin';
import { ApiError } from '../api/client';

const form = reactive({ unionId: '', documentId: '' });
const preview = ref<PermissionPreview | null>(null);
const loading = ref(false);
const error = ref<string | null>(null);

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function messageOf(failure: unknown): string {
  return failure instanceof ApiError
    ? failure.message
    : failure instanceof Error
      ? failure.message
      : '查询失败';
}

async function submit(): Promise<void> {
  preview.value = null;
  error.value = null;
  if (!form.unionId.trim()) {
    error.value = '请填写 union id';
    return;
  }
  if (!UUID_PATTERN.test(form.documentId.trim())) {
    error.value = '文档 ID 必须是 UUID';
    return;
  }
  loading.value = true;
  try {
    preview.value = await getPermissionPreview(form.unionId.trim(), form.documentId.trim());
  } catch (failure) {
    error.value = messageOf(failure);
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <section class="page">
    <h1>权限预览</h1>
    <p>解释某个员工为什么能/不能查看某篇文档；判定与检索共用同一 ACL 逻辑。</p>

    <form class="preview-form" @submit.prevent="submit">
      <label for="preview-union">员工 union id</label>
      <input
        id="preview-union"
        v-model="form.unionId"
        class="dev-input"
        type="text"
        autocomplete="off"
        placeholder="例如 mock-001"
      />
      <label for="preview-document">文档 ID（UUID）</label>
      <input
        id="preview-document"
        v-model="form.documentId"
        class="dev-input"
        type="text"
        autocomplete="off"
        placeholder="00000000-0000-4000-8000-..."
      />
      <TButton theme="primary" type="submit" :loading="loading">查询</TButton>
    </form>

    <TAlert v-if="error" theme="error" :message="error" class="preview-result" />

    <TCard v-if="preview" class="preview-result" title="判定结果">
      <TAlert
        :theme="preview.allowed ? 'success' : 'warning'"
        :message="preview.allowed ? '可访问' : '不可访问'"
      />
      <dl class="preview-grid">
        <dt>员工</dt>
        <dd>
          {{ preview.actor.found ? preview.actor.name : '未找到' }}
          <TTag v-if="preview.actor.status" variant="light">{{ preview.actor.status }}</TTag>
        </dd>
        <dt>文档</dt>
        <dd>《{{ preview.document.title }}》</dd>
        <dt>密级</dt>
        <dd>{{ preview.document.classification }} / 用户密级 {{ preview.clearance }}</dd>
        <dt>原因</dt>
        <dd>
          <ul v-if="preview.reasons.length > 0" class="reason-list">
            <li v-for="reason in preview.reasons" :key="reason.code">
              {{ reason.code }}：{{ reason.message }}
            </li>
          </ul>
          <span v-else>满足组与密级条件</span>
        </dd>
        <dt>用户组</dt>
        <dd>
          <TTag v-for="group in preview.groups" :key="group.id" variant="outline" class="group-tag">
            {{ group.name }}（{{ group.classification }}）
          </TTag>
          <span v-if="preview.groups.length === 0">无</span>
        </dd>
        <dt>部门</dt>
        <dd>{{ preview.departments.map((department) => department.path).join('、') || '无' }}</dd>
      </dl>
    </TCard>
  </section>
</template>
