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
  { colKey: 'createdAt', title: '时间', width: 200 },
  { colKey: 'action', title: '动作', width: 190 },
  { colKey: 'resourceType', title: '资源', width: 140 },
  { colKey: 'resourceId', title: '资源 ID', ellipsis: true },
  { colKey: 'result', title: '结果', width: 100 },
  { colKey: 'reason', title: '原因', width: 150 },
  { colKey: 'actorId', title: '操作者', ellipsis: true },
];

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const filters = reactive({
  actorId: '',
  resourceId: '',
  action: '',
  resourceType: '',
  result: '',
  from: '',
  to: '',
});
const rows = ref<AuditLogRow[]>([]);
const loading = ref(false);
const error = ref<string | null>(null);
const cursor = ref<string | undefined>(undefined);
const nextCursor = ref<string | null>(null);
const history = ref<Array<string | undefined>>([]);
let disposed = false;
let loadSeq = 0;

function messageOf(failure: unknown): string {
  return failure instanceof ApiError
    ? failure.message
    : failure instanceof Error
      ? failure.message
      : '查询失败';
}

function validateFilters(): string | null {
  for (const [value, field] of [
    [filters.actorId, '操作者 ID'],
    [filters.resourceId, '资源 ID'],
  ] as const) {
    if (value.trim() && !UUID_PATTERN.test(value.trim())) {
      return `${field} 必须是 UUID`;
    }
  }
  for (const [value, field] of [
    [filters.from, '开始时间'],
    [filters.to, '结束时间'],
  ] as const) {
    if (value.trim() && Number.isNaN(Date.parse(value))) {
      return `${field} 必须是 ISO 时间`;
    }
  }
  return null;
}

async function load(): Promise<void> {
  const invalid = validateFilters();
  if (invalid) {
    error.value = invalid;
    return;
  }
  const seq = ++loadSeq;
  loading.value = true;
  error.value = null;
  try {
    const page: AuditLogPage = await listAuditLogs({
      actorId: filters.actorId.trim() || undefined,
      resourceId: filters.resourceId.trim() || undefined,
      action: filters.action || undefined,
      resourceType: filters.resourceType || undefined,
      result: filters.result ? (filters.result as 'allowed' | 'denied') : undefined,
      from: filters.from ? new Date(filters.from).toISOString() : undefined,
      to: filters.to ? new Date(filters.to).toISOString() : undefined,
      cursor: cursor.value,
      limit: 50,
    });
    if (disposed || seq !== loadSeq) {
      return;
    }
    rows.value = page.items;
    nextCursor.value = page.nextCursor;
  } catch (failure) {
    if (!disposed && seq === loadSeq) {
      error.value = messageOf(failure);
    }
  } finally {
    if (!disposed && seq === loadSeq) {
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
    <p>仅平台管理员可查看；支持按人/资源/动作/结果/时间过滤与 keyset 分页。</p>

    <form class="audit-filters" @submit.prevent="reset">
      <div class="filter-field">
        <label for="audit-actor">操作者 ID（UUID）</label>
        <input
          id="audit-actor"
          v-model="filters.actorId"
          class="dev-input"
          placeholder="员工 UUID"
        />
      </div>
      <div class="filter-field">
        <label for="audit-resource-id">资源 ID（UUID）</label>
        <input
          id="audit-resource-id"
          v-model="filters.resourceId"
          class="dev-input"
          placeholder="文档/KB UUID"
        />
      </div>
      <div class="filter-field">
        <label for="audit-action">动作</label>
        <input
          id="audit-action"
          v-model="filters.action"
          class="dev-input"
          placeholder="例如 qa.answer"
        />
      </div>
      <div class="filter-field">
        <label for="audit-resource">资源类型</label>
        <input
          id="audit-resource"
          v-model="filters.resourceType"
          class="dev-input"
          placeholder="document / knowledge_base"
        />
      </div>
      <div class="filter-field">
        <label for="audit-from">开始时间（ISO）</label>
        <input
          id="audit-from"
          v-model="filters.from"
          class="dev-input"
          placeholder="2026-12-01T00:00:00Z"
        />
      </div>
      <div class="filter-field">
        <label for="audit-to">结束时间（ISO）</label>
        <input
          id="audit-to"
          v-model="filters.to"
          class="dev-input"
          placeholder="2026-12-31T23:59:59Z"
        />
      </div>
      <div class="filter-field">
        <span class="filter-label">结果</span>
        <TSelect v-model="filters.result" aria-label="结果筛选" :options="RESULT_OPTIONS" />
      </div>
      <div class="filter-actions">
        <TButton theme="primary" type="submit" :loading="loading">查询</TButton>
      </div>
    </form>

    <div v-if="error" class="page-error" role="alert">
      {{ error }}
      <TButton variant="text" @click="load">重试</TButton>
    </div>

    <TTable v-else row-key="id" :data="rows" :columns="columns" :loading="loading" :hover="true">
      <template #createdAt="{ row }">{{ formatDate(row.createdAt) }}</template>
      <template #result="{ row }">
        <TTag :theme="row.result === 'denied' ? 'danger' : 'success'" variant="light">
          {{ row.result === 'denied' ? '拒绝' : '允许' }}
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
