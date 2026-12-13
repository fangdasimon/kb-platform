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
import { computed, onMounted, reactive, ref } from 'vue';

import {
  type AclGroup,
  createKnowledgeBase,
  type Department,
  type KnowledgeBase,
  type KnowledgeBaseInput,
  listAclGroups,
  listDepartments,
  listManagedKnowledgeBases,
  updateKnowledgeBase,
} from '../api/admin';
import { ApiError } from '../api/client';
import { useDialogFocus } from '../ui/dialog-focus';

const PERMISSIONS = [
  { label: '只读', value: 'read' },
  { label: '读写', value: 'write' },
  { label: '管理', value: 'manage' },
];
const CLASSIFICATIONS = [
  { label: '公开（0）', value: 0 },
  { label: '内部（1）', value: 1 },
  { label: '机密（2）', value: 2 },
];

const kbs = ref<KnowledgeBase[]>([]);
const departments = ref<Department[]>([]);
const aclGroups = ref<AclGroup[]>([]);
const loading = ref(true);
const saving = ref(false);
const loadError = ref<string | null>(null);
const formError = ref<string | null>(null);
const dialogFocus = useDialogFocus();
const dialogVisible = ref(false);
const editingId = ref<string | null>(null);
const currentEffectiveAclIds = ref<string[]>([]);

const form = reactive<KnowledgeBaseInput>({
  name: '',
  ownerDeptId: '',
  defaultPermission: 'read',
  classification: 1,
  aclGroupIds: [],
});

const departmentOptions = computed(() =>
  departments.value.map((department) => ({
    label: `${department.name}（${department.path}）`,
    value: department.id,
  })),
);

const aclGroupOptions = computed(() =>
  aclGroups.value.map((group) => ({
    label: `${group.name} · ${group.type}`,
    value: group.id,
  })),
);

const columns = [
  { colKey: 'name', title: '名称', ellipsis: true, minWidth: 260 },
  { colKey: 'ownerDeptPath', title: '所属部门', ellipsis: true, minWidth: 120 },
  { colKey: 'defaultPermission', title: '默认权限', width: 90 },
  { colKey: 'classification', title: '密级', width: 110 },
  { colKey: 'aclGroupIds', title: '例外 ACL', width: 100 },
  { colKey: 'effectiveAclLabel', title: '有效 ACL', minWidth: 140, ellipsis: true },
  { colKey: 'updatedAt', title: '更新时间', width: 140 },
  { colKey: 'op', title: '操作', width: 100 },
];

const tableRows = computed(() =>
  kbs.value.map((kb) => ({ ...kb, effectiveAclLabel: groupNames(kb.effectiveAclGroupIds) })),
);

function groupNames(ids: string[]): string {
  const names = ids.map((id) => aclGroups.value.find((group) => group.id === id)?.name ?? id);
  return names.length > 0 ? names.join('、') : '—';
}

const selectedAclLabel = computed(() => {
  const names = aclGroups.value
    .filter((group) => form.aclGroupIds.includes(group.id))
    .map((group) => group.name);
  return names.length > 0 ? names.join('、') : '无例外，继承库默认';
});

const currentEffectiveAclLabel = computed(() => {
  if (editingId.value) {
    return groupNames(currentEffectiveAclIds.value);
  }
  return '保存后由所属部门子树 + 例外组生成';
});

function formatDate(value: string): string {
  return new Date(value).toLocaleString();
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  return error instanceof Error ? error.message : '请求失败';
}

async function load(): Promise<void> {
  loading.value = true;
  loadError.value = null;
  try {
    const [kbRows, deptRows, groupRows] = await Promise.all([
      listManagedKnowledgeBases(),
      listDepartments(),
      listAclGroups(),
    ]);
    kbs.value = kbRows;
    departments.value = deptRows;
    aclGroups.value = groupRows;
  } catch (error) {
    loadError.value = errorMessage(error);
  } finally {
    loading.value = false;
  }
}

function openCreate(): void {
  dialogFocus.rememberTrigger();
  editingId.value = null;
  form.name = '';
  form.ownerDeptId = '';
  form.defaultPermission = 'read';
  form.classification = 1;
  form.aclGroupIds = [];
  currentEffectiveAclIds.value = [];
  formError.value = null;
  dialogVisible.value = true;
  dialogFocus.onOpening();
}

function openEdit(row: KnowledgeBase): void {
  dialogFocus.rememberTrigger();
  editingId.value = row.id;
  form.name = row.name;
  form.ownerDeptId = row.ownerDeptId;
  form.defaultPermission = row.defaultPermission;
  form.classification = row.classification;
  form.aclGroupIds = [...row.aclGroupIds];
  currentEffectiveAclIds.value = [...row.effectiveAclGroupIds];
  formError.value = null;
  dialogVisible.value = true;
  dialogFocus.onOpening();
}

async function save(): Promise<void> {
  if (form.name.trim().length === 0) {
    formError.value = '请填写知识库名称';
    return;
  }
  if (form.name.trim().length > 120) {
    formError.value = '名称不能超过 120 个字符';
    return;
  }
  if (!form.ownerDeptId) {
    formError.value = '请选择所属部门';
    return;
  }

  saving.value = true;
  formError.value = null;
  try {
    const input: KnowledgeBaseInput = {
      name: form.name.trim(),
      ownerDeptId: form.ownerDeptId,
      defaultPermission: form.defaultPermission,
      classification: form.classification,
      aclGroupIds: form.aclGroupIds,
    };
    if (editingId.value) {
      await updateKnowledgeBase(editingId.value, input);
      MessagePlugin.success('知识库已更新');
    } else {
      await createKnowledgeBase(input);
      MessagePlugin.success('知识库已创建');
    }
    dialogVisible.value = false;
    await load();
  } catch (error) {
    formError.value = errorMessage(error);
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>

<template>
  <section class="page">
    <div class="page-header">
      <div>
        <h1>知识库</h1>
        <p>按部门维护知识库；新文档默认继承库的有效 ACL。</p>
      </div>
      <TButton theme="primary" @click="openCreate">新建知识库</TButton>
    </div>

    <div v-if="loadError" class="page-error" role="alert">
      {{ loadError }}
      <TButton variant="text" @click="load">重试</TButton>
    </div>

    <TTable
      v-else
      row-key="id"
      :data="tableRows"
      :columns="columns"
      :loading="loading"
      :hover="true"
    >
      <template #ownerDeptPath="{ row }">{{ row.ownerDeptPath || '—' }}</template>
      <template #defaultPermission="{ row }">
        {{
          PERMISSIONS.find((item) => item.value === row.defaultPermission)?.label ??
          row.defaultPermission
        }}
      </template>
      <template #classification="{ row }">
        {{
          CLASSIFICATIONS.find((item) => item.value === row.classification)?.label ??
          row.classification
        }}
      </template>
      <template #aclGroupIds="{ row }">
        <TTag v-if="row.aclGroupIds.length > 0" variant="light"
          >{{ row.aclGroupIds.length }} 个例外</TTag
        >
        <span v-else>继承</span>
      </template>
      <template #updatedAt="{ row }">{{ formatDate(row.updatedAt) }}</template>
      <template #op="{ row }">
        <RouterLink
          class="table-link"
          :to="{ name: 'documents', query: { kb: row.id } }"
          :aria-label="`查看 ${row.name} 的文档`"
          >文档</RouterLink
        >
        <TButton variant="text" :aria-label="`编辑 ${row.name}`" @click="openEdit(row)"
          >编辑</TButton
        >
      </template>
      <template #empty>
        <div class="empty-state">
          <p>暂无知识库</p>
          <TButton theme="primary" variant="outline" @click="openCreate">新建第一个</TButton>
        </div>
      </template>
    </TTable>

    <TDialog
      v-model:visible="dialogVisible"
      :header="editingId ? '编辑知识库' : '新建知识库'"
      :confirm-btn="{ content: '保存', loading: saving }"
      width="min(640px, 92vw)"
      role="dialog"
      aria-modal="true"
      tabindex="-1"
      :aria-label="editingId ? '编辑知识库' : '新建知识库'"
      @confirm="save"
      @opened="dialogFocus.onOpened"
      @closed="dialogFocus.onClosed"
    >
      <TForm label-width="110px">
        <TFormItem label="名称" required>
          <TInput
            v-model="form.name"
            aria-label="知识库名称"
            placeholder="例如 研发制度库"
            maxlength="120"
          />
        </TFormItem>
        <TFormItem label="所属部门" required>
          <TSelect
            v-model="form.ownerDeptId"
            aria-label="所属部门"
            :options="departmentOptions"
            placeholder="请选择部门"
            filterable
          />
        </TFormItem>
        <TFormItem label="默认权限">
          <TSelect v-model="form.defaultPermission" :options="PERMISSIONS" />
        </TFormItem>
        <TFormItem label="密级">
          <TSelect v-model="form.classification" :options="CLASSIFICATIONS" />
        </TFormItem>
        <TFormItem label="额外 ACL 组" help="不选则只继承所属部门的子树可见组">
          <TSelect
            v-model="form.aclGroupIds"
            :options="aclGroupOptions"
            multiple
            filterable
            placeholder="可多选"
          />
        </TFormItem>
        <TFormItem label="例外摘要">{{ selectedAclLabel }}</TFormItem>
        <TFormItem label="当前已生效 ACL">{{ currentEffectiveAclLabel }}</TFormItem>
      </TForm>
      <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
    </TDialog>
  </section>
</template>
