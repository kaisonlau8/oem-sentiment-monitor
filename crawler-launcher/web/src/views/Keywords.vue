<template>
  <div>
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px">
      <h2 style="margin: 0">关键词管理</h2>
      <div>
        <el-button @click="syncFromFeishu" :loading="syncing">从飞书同步</el-button>
        <el-button type="primary" @click="openCreateDialog">新增关键词</el-button>
      </div>
    </div>

    <!-- 筛选 -->
    <el-form :inline="true" style="margin-bottom: 16px">
      <el-form-item label="分组">
        <el-select v-model="filters.group_name" placeholder="全部" clearable style="width: 140px" @change="loadKeywords">
          <el-option v-for="g in groups" :key="g" :label="g" :value="g" />
        </el-select>
      </el-form-item>
      <el-form-item label="平台">
        <el-select v-model="filters.platform" placeholder="全部" clearable style="width: 140px" @change="loadKeywords">
          <el-option label="抖音" value="douyin" />
          <el-option label="小红书" value="xiaohongshu" />
        </el-select>
      </el-form-item>
    </el-form>

    <!-- 关键词列表 -->
    <el-table :data="keywords" stripe v-loading="loading">
      <el-table-column prop="keyword" label="关键词" min-width="200" />
      <el-table-column prop="group_name" label="分组" width="120">
        <template #default="{ row }">{{ row.group_name || '-' }}</template>
      </el-table-column>
      <el-table-column prop="group_id" label="关键词组ID" width="120" show-overflow-tooltip>
        <template #default="{ row }">{{ row.group_id || '-' }}</template>
      </el-table-column>
      <el-table-column prop="created_by" label="创建人" width="100" show-overflow-tooltip>
        <template #default="{ row }">{{ row.created_by || '-' }}</template>
      </el-table-column>
      <el-table-column prop="platform" label="平台" width="100">
        <template #default="{ row }">{{ row.platform ? (row.platform === 'douyin' ? '抖音' : '小红书') : '全部' }}</template>
      </el-table-column>
      <el-table-column prop="notes" label="备注" min-width="150" show-overflow-tooltip>
        <template #default="{ row }">{{ row.notes || '-' }}</template>
      </el-table-column>
      <el-table-column prop="last_searched_at" label="上次搜索" width="160">
        <template #default="{ row }">{{ row.last_searched_at ? new Date(row.last_searched_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '-' }}</template>
      </el-table-column>
      <el-table-column label="操作" width="220" fixed="right">
        <template #default="{ row }">
          <el-button size="small" @click="openEditDialog(row)">编辑</el-button>
          <el-button type="primary" size="small" @click="createSearchTask(row)">搜索</el-button>
          <el-button type="danger" size="small" plain @click="doDelete(row.id)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <!-- 新增/编辑弹窗 -->
    <el-dialog v-model="showDialog" :title="editingId ? '编辑关键词' : '新增关键词'" width="480px">
      <el-form label-width="80px">
        <el-form-item label="关键词">
          <el-input v-model="form.keyword" placeholder="如：武汉 二手车 现车" />
        </el-form-item>
        <el-form-item label="分组">
          <el-select v-model="form.group_name" style="width: 100%" clearable filterable allow-create placeholder="选择或输入分组">
            <el-option v-for="g in groups" :key="g" :label="g" :value="g" />
          </el-select>
        </el-form-item>
        <el-form-item label="平台">
          <el-select v-model="form.platform" style="width: 100%" clearable placeholder="全部平台">
            <el-option label="全部平台" :value="undefined" />
            <el-option label="抖音" value="douyin" />
            <el-option label="小红书" value="xiaohongshu" />
          </el-select>
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="form.notes" type="textarea" :rows="2" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showDialog = false">取消</el-button>
        <el-button type="primary" @click="saveKeyword" :loading="saving">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  fetchKeywords, createKeyword, updateKeyword, deleteKeyword,
  fetchKeywordGroups, crawlRun, syncFromFeishu as apiSyncFromFeishu,
} from '../api';

const keywords = ref<any[]>([]);
const groups = ref<string[]>([]);
const loading = ref(false);
const syncing = ref(false);
const filters = ref<Record<string, string>>({});
const showDialog = ref(false);
const saving = ref(false);
const editingId = ref<number | null>(null);

const form = ref({
  keyword: '',
  group_name: '',
  platform: undefined as string | undefined,
  notes: '',
});

async function loadKeywords() {
  loading.value = true;
  try {
    const res = await fetchKeywords(filters.value);
    keywords.value = res.data || [];
  } finally {
    loading.value = false;
  }
}

async function loadGroups() {
  const res = await fetchKeywordGroups();
  groups.value = res.data || [];
}

function openCreateDialog() {
  editingId.value = null;
  form.value = { keyword: '', group_name: '', platform: undefined, notes: '' };
  showDialog.value = true;
}

function openEditDialog(row: any) {
  editingId.value = row.id;
  form.value = {
    keyword: row.keyword,
    group_name: row.group_name || '',
    platform: row.platform || undefined,
    notes: row.notes || '',
  };
  showDialog.value = true;
}

async function saveKeyword() {
  if (!form.value.keyword.trim()) return ElMessage.warning('请输入关键词');
  saving.value = true;
  try {
    if (editingId.value) {
      await updateKeyword(editingId.value, {
        keyword: form.value.keyword,
        group_name: form.value.group_name,
        platform: form.value.platform,
        notes: form.value.notes,
      });
    } else {
      await createKeyword({
        keyword: form.value.keyword,
        group_name: form.value.group_name,
        platform: form.value.platform,
        notes: form.value.notes,
      });
    }
    showDialog.value = false;
    ElMessage.success(editingId.value ? '已更新' : '已添加');
    loadKeywords();
    loadGroups();
  } finally {
    saving.value = false;
  }
}

async function doDelete(id: number) {
  await ElMessageBox.confirm('确定删除该关键词？', '确认');
  await deleteKeyword(id);
  ElMessage.success('已删除');
  loadKeywords();
  loadGroups();
}

async function createSearchTask(row: any) {
  const platforms = row.platform ? [row.platform] : ['douyin', 'xiaohongshu'];
  try {
    await crawlRun({
      task_type: 'keyword_search',
      params: { keyword: row.keyword, platforms, max_pages: 3 },
    });
    ElMessage.success('搜索任务已创建并启动');
  } catch (e: any) {
    if (e.response?.status === 409) {
      ElMessage.warning('并发任务已满（最多 3 个），请稍后再试');
    } else {
      throw e;
    }
  }
}

async function syncFromFeishu() {
  syncing.value = true;
  try {
    const res = await apiSyncFromFeishu('keywords');
    const r = res.data.keywords;
    ElMessage.success(`已从飞书同步 ${r.synced} 条关键词（跳过 ${r.skipped} 条）`);
    loadKeywords();
    loadGroups();
  } catch (e: any) {
    ElMessage.error(e?.response?.data?.message || '同步失败，请先在系统设置中配置飞书');
  } finally {
    syncing.value = false;
  }
}

onMounted(() => {
  loadKeywords();
  loadGroups();
});
</script>
