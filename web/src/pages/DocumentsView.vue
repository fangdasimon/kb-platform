<script setup lang="ts">
import {
  Button as TButton,
  Dialog as TDialog,
  Form as TForm,
  FormItem as TFormItem,
  Input as TInput,
  MessagePlugin,
  Select as TSelect,
  Table as TTable,
  Tag as TTag,
} from 'tdesign-vue-next';
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import {
  type AclGroup,
  type DocumentAcl,
  type DocumentRow,
  getDocumentAcl,
  listAclGroups,
  listDocuments,
  listManagedKnowledgeBases,
  type KnowledgeBase,
  updateDocumentAcl,
  uploadDocument,
} from '../api/admin';
import { ApiError } from '../api/client';
import AppIcon from '../components/AppIcon.vue';
import { useDialogFocus } from '../ui/dialog-focus';

const STATUS_LABELS: Record<string, string> = {
  pending: '排队中',
  parsing: '解析中',
  chunking: '分块中',
  embedding: '向量化中',
  completed: '已完成',
  failed: '失败',
};
const ACTIVE_STATUSES = new Set(['pending', 'parsing', 'chunking', 'embedding']);
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const ALLOWED_EXTENSIONS = ['.pdf', '.md', '.txt', '.docx'];
const CLASSIFICATIONS = [
  { label: '公开（0）', value: 0 },
  { label: '内部（1）', value: 1 },
  { label: '机密（2）', value: 2 },
];
const STATUS_OPTIONS = [
  { label: '全部状态', value: '' },
  ...Object.entries(STATUS_LABELS).map(([value, label]) => ({ label, value })),
];
const CLASSIFICATION_OPTIONS = [
  { label: '全部密级', value: '' },
  ...CLASSIFICATIONS.map((item) => ({ label: item.label, value: String(item.value) })),
];

const route = useRoute();
const router = useRouter();
const kbs = ref<KnowledgeBase[]>([]);
const selectedKbId = ref('');
const documents = ref<DocumentRow[]>([]);
const aclGroups = ref<AclGroup[]>([]);
const loading = ref(true);
const error = ref<string | null>(null);
const errorScope = ref<'options' | 'page'>('options');
const statusFilter = ref('');
const classificationFilter = ref('');
const cursor = ref<string | undefined>(undefined);
const nextCursor = ref<string | null>(null);
const cursorHistory = ref<Array<string | undefined>>([]);
let pollTimer: ReturnType<typeof setTimeout> | undefined;
let loadSeq = 0;
let disposed = false;
let aclRequestId = 0;
const fileInput = ref<HTMLInputElement | null>(null);

function currentKbCeiling(): number {
  return kbs.value.find((item) => item.id === selectedKbId.value)?.classification ?? 2;
}

const uploadVisible = ref(false);
const uploading = ref(false);
const uploadError = ref<string | null>(null);
const uploadFile = ref<File | null>(null);
const dragActive = ref(false);
const uploadForm = reactive({
  title: '',
  classification: 1,
  aclGroupIds: [] as string[],
});

const aclVisible = ref(false);
const aclLoading = ref(false);
const aclSaving = ref(false);
const aclError = ref<string | null>(null);
const uploadFocus = useDialogFocus();
const aclFocus = useDialogFocus();
const aclDocument = ref<DocumentRow | null>(null);
const aclForm = reactive<{ aclGroupIds: string[]; current: DocumentAcl | null }>({
  aclGroupIds: [],
  current: null,
});

const kbOptions = computed(() => kbs.value.map((kb) => ({ label: kb.name, value: kb.id })));
const aclGroupOptions = computed(() =>
  aclGroups.value.map((group) => ({ label: `${group.name} · ${group.type}`, value: group.id })),
);
function groupNames(ids: string[]): string {
  return (
    ids.map((id) => aclGroups.value.find((group) => group.id === id)?.name ?? id).join('、') || '—'
  );
}

const aclCurrentLabel = computed(() => groupNames(aclForm.current?.aclGroupIds ?? []));
const aclKbDefaultLabel = computed(() => groupNames(aclForm.current?.kbEffectiveAclGroupIds ?? []));

const uploadClassificationOptions = computed(() => {
  const kb = kbs.value.find((item) => item.id === selectedKbId.value);
  const max = kb?.classification ?? 2;
  return CLASSIFICATIONS.filter((item) => item.value <= max);
});

const columns = [
  { colKey: 'title', title: '标题', ellipsis: true, minWidth: 220 },
  { colKey: 'status', title: '状态', width: 110 },
  { colKey: 'errorCode', title: '失败原因', width: 100, ellipsis: true },
  { colKey: 'progress', title: '进度', width: 90 },
  { colKey: 'classification', title: '密级', width: 110 },
  { colKey: 'aclGroupIds', title: '文档 ACL', width: 110 },
  { colKey: 'updatedAt', title: '更新时间', width: 150 },
  { colKey: 'op', title: '操作', width: 90 },
];

function errorMessage(failure: unknown): string {
  return failure instanceof ApiError
    ? failure.message
    : failure instanceof Error
      ? failure.message
      : '请求失败';
}

function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

function classificationLabel(value: number): string {
  return CLASSIFICATIONS.find((item) => item.value === value)?.label ?? String(value);
}

function formatDate(value: string): string {
  return new Date(value).toLocaleString();
}

function stopPolling(): void {
  if (pollTimer) {
    globalThis.clearTimeout(pollTimer);
    pollTimer = undefined;
  }
}

async function loadDocuments(): Promise<void> {
  const seq = ++loadSeq;
  stopPolling();
  if (!selectedKbId.value) {
    documents.value = [];
    loading.value = false;
    return;
  }
  loading.value = true;
  error.value = null;
  errorScope.value = 'page';
  try {
    const page = await listDocuments(selectedKbId.value, {
      status: statusFilter.value || undefined,
      classification:
        classificationFilter.value === '' ? undefined : Number(classificationFilter.value),
      cursor: cursor.value,
      limit: 20,
    });
    if (disposed || seq !== loadSeq) {
      return;
    }
    documents.value = page.data;
    nextCursor.value = page.nextCursor;
    if (page.data.some((document) => ACTIVE_STATUSES.has(document.status))) {
      pollTimer = globalThis.setTimeout(() => {
        if (!disposed && seq === loadSeq) {
          void loadDocuments();
        }
      }, 3_000);
    }
  } catch (failure) {
    if (disposed || seq !== loadSeq) {
      return;
    }
    error.value = errorMessage(failure);
    errorScope.value = 'page';
  } finally {
    if (seq === loadSeq) {
      loading.value = false;
    }
  }
}

async function loadOptions(): Promise<void> {
  loading.value = true;
  error.value = null;
  errorScope.value = 'options';
  try {
    const [kbRows, groupRows] = await Promise.all([listManagedKnowledgeBases(), listAclGroups()]);
    if (disposed) {
      return;
    }
    kbs.value = kbRows;
    aclGroups.value = groupRows;
    const requested = typeof route.query.kb === 'string' ? route.query.kb : '';
    selectedKbId.value = kbRows.some((kb) => kb.id === requested)
      ? requested
      : (kbRows[0]?.id ?? '');
    await loadDocuments();
  } catch (failure) {
    error.value = errorMessage(failure);
    errorScope.value = 'options';
    loading.value = false;
  }
}

function retry(): void {
  if (errorScope.value === 'options') {
    void loadOptions();
    return;
  }
  void loadDocuments();
}

function resetPaging(): void {
  cursor.value = undefined;
  cursorHistory.value = [];
  nextCursor.value = null;
  void loadDocuments();
}

function nextPage(): void {
  if (!nextCursor.value) {
    return;
  }
  cursorHistory.value.push(cursor.value);
  cursor.value = nextCursor.value;
  void loadDocuments();
}

function previousPage(): void {
  const previous = cursorHistory.value.pop();
  cursor.value = previous;
  void loadDocuments();
}

function openUpload(): void {
  uploadFocus.rememberTrigger();
  uploadFile.value = null;
  if (fileInput.value) {
    fileInput.value.value = '';
  }
  uploadForm.title = '';
  uploadForm.classification = Math.min(1, currentKbCeiling());
  uploadForm.aclGroupIds = [];
  uploadError.value = null;
  uploadVisible.value = true;
  uploadFocus.onOpening();
}

function acceptFile(file: File | null): void {
  if (!file) {
    uploadFile.value = null;
    return;
  }
  const lower = file.name.toLowerCase();
  if (!ALLOWED_EXTENSIONS.some((extension) => lower.endsWith(extension))) {
    uploadFile.value = null;
    uploadError.value = '仅支持 PDF / Markdown / TXT / DOCX';
    return;
  }
  if (file.size === 0) {
    uploadFile.value = null;
    uploadError.value = '文件为空';
    return;
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    uploadFile.value = null;
    uploadError.value = '文件超过 50MB 上限';
    return;
  }
  uploadError.value = null;
  uploadFile.value = file;
  if (!uploadForm.title.trim()) {
    uploadForm.title = file.name.replace(/\.[^.]+$/, '');
  }
}

function onFileChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  acceptFile(input.files?.[0] ?? null);
}

function onDrop(event: DragEvent): void {
  dragActive.value = false;
  acceptFile(event.dataTransfer?.files?.[0] ?? null);
}

function onKbChange(value: unknown): void {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return;
  }
  selectedKbId.value = String(value);
  void router.replace({ query: { ...route.query, kb: selectedKbId.value } });
  resetPaging();
}

async function submitUpload(): Promise<void> {
  if (!uploadFile.value) {
    uploadError.value = '请选择文件';
    return;
  }
  if (!selectedKbId.value) {
    uploadError.value = '请先选择知识库';
    return;
  }
  uploading.value = true;
  uploadError.value = null;
  try {
    await uploadDocument({
      kbId: selectedKbId.value,
      file: uploadFile.value,
      title: uploadForm.title,
      classification: uploadForm.classification,
      aclGroupIds: uploadForm.aclGroupIds,
    });
    MessagePlugin.success('已提交入库，状态会自动刷新');
    uploadVisible.value = false;
    statusFilter.value = '';
    classificationFilter.value = '';
    cursor.value = undefined;
    cursorHistory.value = [];
    await loadDocuments();
  } catch (failure) {
    uploadError.value = errorMessage(failure);
  } finally {
    uploading.value = false;
  }
}

async function openAcl(row: DocumentRow): Promise<void> {
  aclFocus.rememberTrigger();
  const requestId = ++aclRequestId;
  aclDocument.value = row;
  aclVisible.value = true;
  aclFocus.onOpening();
  aclLoading.value = true;
  aclError.value = null;
  aclForm.current = null;
  aclForm.aclGroupIds = [];
  try {
    const current = await getDocumentAcl(row.id);
    if (requestId !== aclRequestId || aclDocument.value?.id !== row.id) {
      return;
    }
    aclForm.current = current;
    aclForm.aclGroupIds = [...current.aclGroupIds];
  } catch (failure) {
    if (requestId === aclRequestId && aclDocument.value?.id === row.id) {
      aclError.value = errorMessage(failure);
    }
  } finally {
    if (requestId === aclRequestId) {
      aclLoading.value = false;
    }
  }
}

async function saveAcl(): Promise<void> {
  if (!aclDocument.value || aclLoading.value) {
    return;
  }
  if (aclForm.aclGroupIds.length === 0) {
    aclError.value = '文档 ACL 至少需要一个组';
    return;
  }
  aclSaving.value = true;
  aclError.value = null;
  try {
    await updateDocumentAcl(aclDocument.value.id, aclForm.aclGroupIds);
    MessagePlugin.success('文档 ACL 已更新');
    aclVisible.value = false;
    await loadDocuments();
  } catch (failure) {
    aclError.value = errorMessage(failure);
  } finally {
    aclSaving.value = false;
  }
}

watch(selectedKbId, () => {
  if (uploadForm.classification > currentKbCeiling()) {
    uploadForm.classification = currentKbCeiling();
  }
});

onMounted(loadOptions);
onBeforeUnmount(() => {
  disposed = true;
  loadSeq += 1;
  stopPolling();
});
</script>

<template>
  <section class="page">
    <div class="page-header">
      <div>
        <h1>文档</h1>
        <p>上传文档、查看入库状态，并按需覆盖单篇文档的 ACL。</p>
      </div>
      <TButton theme="primary" :disabled="!selectedKbId" @click="openUpload">上传文档</TButton>
    </div>

    <div class="toolbar">
      <TSelect
        v-model="selectedKbId"
        aria-label="知识库"
        :options="kbOptions"
        placeholder="选择知识库"
        class="toolbar-kb"
        @change="onKbChange"
      />
      <TSelect
        v-model="statusFilter"
        aria-label="状态筛选"
        :options="STATUS_OPTIONS"
        @change="resetPaging"
      />
      <TSelect
        v-model="classificationFilter"
        aria-label="密级筛选"
        :options="CLASSIFICATION_OPTIONS"
        @change="resetPaging"
      />
    </div>

    <div v-if="error" class="page-error" role="alert">
      {{ error }}
      <TButton variant="text" @click="retry">重试</TButton>
    </div>

    <TTable
      v-else
      row-key="id"
      :data="documents"
      :columns="columns"
      :loading="loading"
      :hover="true"
    >
      <template #status="{ row }">
        <TTag
          :theme="
            row.status === 'failed' ? 'danger' : row.status === 'completed' ? 'success' : 'default'
          "
          variant="light"
        >
          {{ statusLabel(row.status) }}
        </TTag>
      </template>
      <template #progress="{ row }">{{ row.progress }}%</template>
      <template #classification="{ row }">{{ classificationLabel(row.classification) }}</template>
      <template #aclGroupIds="{ row }">
        <TTag v-if="row.aclGroupIds.length > 0" variant="light"
          >已配置 {{ row.aclGroupIds.length }} 组</TTag
        >
        <span v-else>继承</span>
      </template>
      <template #updatedAt="{ row }">{{ formatDate(row.updatedAt) }}</template>
      <template #op="{ row }">
        <TButton variant="text" :aria-label="`设置 ${row.title} 的 ACL`" @click="openAcl(row)">
          文档 ACL
        </TButton>
      </template>
      <template #empty>
        <div class="empty-state">
          <p>{{ selectedKbId ? '暂无文档' : '请选择知识库' }}</p>
        </div>
      </template>
    </TTable>

    <div class="pager">
      <TButton variant="outline" :disabled="cursorHistory.length === 0" @click="previousPage">
        上一页
      </TButton>
      <TButton variant="outline" :disabled="!nextCursor" @click="nextPage">下一页</TButton>
    </div>

    <TDialog
      v-model:visible="uploadVisible"
      header="上传文档"
      :confirm-btn="{ content: '上传', loading: uploading }"
      width="min(560px, 92vw)"
      role="dialog"
      aria-modal="true"
      aria-label="上传文档"
      tabindex="-1"
      @confirm="submitUpload"
      @opened="uploadFocus.onOpened"
      @closed="uploadFocus.onClosed"
    >
      <TForm label-width="100px">
        <TFormItem label="文件" required>
          <label
            class="upload-drop"
            :class="{ 'is-active': dragActive }"
            @dragenter.prevent="dragActive = true"
            @dragover.prevent="dragActive = true"
            @dragleave.prevent="dragActive = false"
            @drop.prevent="onDrop"
          >
            <input
              ref="fileInput"
              class="sr-only"
              type="file"
              accept=".pdf,.md,.txt,.docx"
              aria-label="选择文档"
              @change="onFileChange"
            />
            <span class="upload-drop-icon"><AppIcon name="upload" :size="26" /></span>
            <strong>{{ uploadFile ? uploadFile.name : '把文件拖到这里，或点击选择' }}</strong>
            <span class="upload-drop-hint">支持 PDF / Markdown / TXT / DOCX，最大 50MB</span>
            <span v-if="uploadFile" class="upload-drop-size">
              {{ (uploadFile.size / 1024 / 1024).toFixed(1) }} MB
            </span>
          </label>
        </TFormItem>
        <TFormItem label="标题">
          <TInput v-model="uploadForm.title" aria-label="文档标题" placeholder="默认使用文件名" />
        </TFormItem>
        <TFormItem label="密级">
          <TSelect v-model="uploadForm.classification" :options="uploadClassificationOptions" />
        </TFormItem>
        <TFormItem label="文档 ACL" help="不选则继承知识库有效 ACL">
          <TSelect
            v-model="uploadForm.aclGroupIds"
            :options="aclGroupOptions"
            multiple
            filterable
            placeholder="可多选"
          />
        </TFormItem>
      </TForm>
      <p v-if="uploadError" class="form-error" role="alert">{{ uploadError }}</p>
    </TDialog>

    <TDialog
      v-model:visible="aclVisible"
      :header="aclDocument ? `文档 ACL · ${aclDocument.title}` : '文档 ACL'"
      :confirm-btn="{ content: '保存', loading: aclSaving, disabled: aclLoading }"
      width="min(560px, 92vw)"
      role="dialog"
      aria-modal="true"
      :aria-label="aclDocument ? `文档 ACL · ${aclDocument.title}` : '文档 ACL'"
      tabindex="-1"
      @confirm="saveAcl"
      @opened="aclFocus.onOpened"
      @closed="aclFocus.onClosed"
    >
      <p v-if="aclLoading">加载中…</p>
      <template v-else>
        <p>当前文档 ACL：{{ aclCurrentLabel }}</p>
        <p>库默认 ACL：{{ aclKbDefaultLabel }}</p>
        <label class="acl-label" for="document-acl-groups">文档 ACL 组</label>
        <TSelect
          id="document-acl-groups"
          v-model="aclForm.aclGroupIds"
          aria-label="文档 ACL 组"
          :options="aclGroupOptions"
          multiple
          filterable
          placeholder="至少选择一个 ACL 组"
        />
        <p v-if="aclError" class="form-error" role="alert">{{ aclError }}</p>
      </template>
    </TDialog>
  </section>
</template>
