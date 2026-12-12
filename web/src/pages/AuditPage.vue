<script setup lang="ts">
import {
  Button as TButton,
  Select as TSelect,
  Table as TTable,
  Tag as TTag,
} from 'tdesign-vue-next';
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue';

import { type AuditLogPage, type AuditLogRow, listAuditLogs } from '../api/admin';
import { ApiError } from '../api/client';

const RESULT_OPTIONS = [
  { label: '全部结果', value: '' },
  { label: 'allowed', value: 'allowed' },
  { label: 'denied', value: 'denied' },
];
const columns = [
  { colKey: 'createdAt', title: '时间', width: 180 },
  { colKey: 'action', title: '动作', width: 190 },
  { colKey: 'resourceType', title: '资源', width: 140 },
  { colKey: 'resourceId', title: '资源 ID', ellipsis: true },
  { colKey: 'result', title: '结果', width: 100 },
  { colKey: 'reason', title: '原因', width: 150 },
  { colKey: 'actorId', title: '操作者', ellipsis: true },
];

const filters = reactive({ action: '', resourceType: '', result: '' });
const rows = ref<AuditLogRow[]>([]);
const loading = ref(false);
const error = ref<string | null>(null);
const cursor = ref<string | undefined>(undefined);
const nextCursor = ref<string | null>(null);
const history = ref<Array<string | undefined>>([]);
let disposed = false;

function messageOf(failure: unknown): string {
  return failure instanceof ApiError
    ? failure.message
    : failure instanceof Error
      ? failure.message
      : '查询失败';
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    const page: AuditLogPage = await listAuditLogs({
      action: filters.action || undefined,
      resourceType: filters.resourceType || undefined,
      result: filters.result ? (filters.result as 'allowed' | 'denied') : undefined,
      cursor: cursor.value,
      limit: 50,
    });
    if (disposed) {
      return;
    }
    rows.value = page.items;
    nextCursor.value = page.nextCursor;
  } catch (failure) {
    if (!disposed) {
      error.value = messageOf(failure);
    }
  } finally {
    if (!disposed) {
      loading.value = false;
    }
  }
}

function reset(): void {
  cursor.value = undefined;
  history.value = [];
  nextCursor.value = null;
  void load();
}

function nextPage(): void {
  if (!nextCursor.value) {
    return;
  }
  history.value.push(cursor.value);
  cursor.value = nextCursor.value;
  void load();
}

function previousPage(): void {
  cursor.value = history.value.pop();
  void load();
}

function formatDate(value: string): string {
  return new Date(value).toLocaleString();
}

onMounted(load);
onBeforeUnmount(() => {
  disposed = true;
});
</script>

<template>
  <section class="page">
    <h1>审计日志</h1>
    <p>仅平台管理员可查看；支持按动作、资源类型、结果过滤与 keyset 分页。</p>

    <form class="audit-filters" @submit.prevent="reset">
      <label for="audit-action">动作</label>
      <input
        id="audit-action"
        v-model="filters.action"
        class="dev-input"
        placeholder="例如 qa.answer"
      />
      <label for="audit-resource">资源类型</label>
      <input
        id="audit-resource"
        v-model="filters.resourceType"
        class="dev-input"
        placeholder="document / knowledge_base"
      />
      <TSelect v-model="filters.result" aria-label="结果筛选" :options="RESULT_OPTIONS" />
      <TButton theme="primary" type="submit" :loading="loading">查询</TButton>
    </form>

    <div v-if="error" class="page-error" role="alert">
      {{ error }}
      <TButton variant="text" @click="load">重试</TButton>
    </div>

    <TTable v-else row-key="id" :data="rows" :columns="columns" :loading="loading" :hover="true">
      <template #createdAt="{ row }">{{ formatDate(row.createdAt) }}</template>
      <template #result="{ row }">
        <TTag :theme="row.result === 'denied' ? 'danger' : 'success'" variant="light">
          {{ row.result }}
        </TTag>
      </template>
      <template #empty>
        <div class="empty-state"><p>暂无审计记录</p></div>
      </template>
    </TTable>

    <div class="pager">
      <TButton variant="outline" :disabled="history.length === 0" @click="previousPage"
        >上一页</TButton
      >
      <TButton variant="outline" :disabled="!nextCursor" @click="nextPage">下一页</TButton>
    </div>
  </section>
</template>
