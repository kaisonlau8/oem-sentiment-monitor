<template>
  <div>
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px">
      <h2 style="margin: 0">竞品配置</h2>
      <div>
        <el-button @click="syncFromFeishu" :loading="syncing">从飞书同步</el-button>
        <el-button @click="showImportDialog = true">批量导入</el-button>
        <el-button type="primary" @click="openCreateDialog">新增竞品</el-button>
      </div>
    </div>

    <!-- 筛选 -->
    <el-form :inline="true" style="margin-bottom: 16px">
      <el-form-item label="平台">
        <el-select v-model="filters.platform" placeholder="全部" clearable style="width: 140px" @change="loadCompetitors">
          <el-option label="抖音" value="douyin" />
          <el-option label="小红书" value="xiaohongshu" />
        </el-select>
      </el-form-item>
      <el-form-item label="分组">
        <el-select v-model="filters.group_name" placeholder="全部" clearable style="width: 140px" @change="loadCompetitors">
          <el-option v-for="g in groups" :key="g" :label="g" :value="g" />
        </el-select>
      </el-form-item>
    </el-form>

    <!-- 竞品列表 -->
    <el-table :data="competitors" stripe v-loading="loading">
      <el-table-column prop="platform" label="平台" width="100">
        <template #default="{ row }">{{ row.platform === 'douyin' ? '抖音' : '小红书' }}</template>
      </el-table-column>
      <el-table-column prop="nickname" label="昵称" width="140">
        <template #default="{ row }">{{ row.nickname || '-' }}</template>
      </el-table-column>
      <el-table-column prop="platform_account_id" label="账号ID" min-width="200" show-overflow-tooltip />
      <el-table-column prop="group_name" label="分组" width="120">
        <template #default="{ row }">{{ row.group_name || '-' }}</template>
      </el-table-column>
      <el-table-column prop="group_id" label="竞品组ID" width="120" show-overflow-tooltip>
        <template #default="{ row }">{{ row.group_id || '-' }}</template>
      </el-table-column>
      <el-table-column prop="created_by" label="创建人" width="100" show-overflow-tooltip>
        <template #default="{ row }">{{ row.created_by || '-' }}</template>
      </el-table-column>
      <el-table-column prop="notes" label="备注" min-width="150" show-overflow-tooltip>
        <template #default="{ row }">{{ row.notes || '-' }}</template>
      </el-table-column>
      <el-table-column prop="last_monitored_at" label="上次监控" width="160">
        <template #default="{ row }">{{ row.last_monitored_at ? new Date(row.last_monitored_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '-' }}</template>
      </el-table-column>
      <el-table-column label="操作" width="160" fixed="right" class-name="col-actions">
        <template #default="{ row }">
          <span class="row-actions">
            <el-button link type="primary" size="small" @click="openEditDialog(row)">编辑</el-button>
            <el-button link type="primary" size="small" @click="openMonitorOpts(row)">监控</el-button>
            <el-button link type="danger" size="small" @click="doDelete(row.id)">删除</el-button>
          </span>
        </template>
      </el-table-column>
    </el-table>

    <!-- 新增/编辑弹窗 -->
    <el-dialog v-model="showDialog" :title="editingId ? '编辑竞品' : '新增竞品'" width="480px">
      <el-form label-width="80px">
        <el-form-item label="平台">
          <el-select v-model="form.platform" style="width: 100%" :disabled="!!editingId">
            <el-option label="抖音" value="douyin" />
            <el-option label="小红书" value="xiaohongshu" />
          </el-select>
        </el-form-item>
        <el-form-item label="账号ID">
          <el-input v-model="form.platform_account_id" :disabled="!!editingId" placeholder="抖音号 / sec_uid / 主页链接，或小红书 user_id" />
        </el-form-item>
        <el-form-item label="昵称">
          <el-input v-model="form.nickname" placeholder="账号昵称（选填）" />
        </el-form-item>
        <el-form-item label="分组">
          <el-select v-model="form.group_name" style="width: 100%" clearable filterable allow-create placeholder="选择或输入分组">
            <el-option v-for="g in groups" :key="g" :label="g" :value="g" />
          </el-select>
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="form.notes" type="textarea" :rows="2" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showDialog = false">取消</el-button>
        <el-button type="primary" @click="saveCompetitor" :loading="saving">保存</el-button>
      </template>
    </el-dialog>

    <!-- 监控参数弹窗 -->
    <el-dialog v-model="showMonitorOpts" title="启动竞品监控" width="420px">
      <el-form label-width="100px">
        <el-form-item label="竞品账号">
          <span>{{ monitorTarget?.nickname || monitorTarget?.platform_account_id }}</span>
        </el-form-item>
        <el-form-item label="作品数">
          <el-input-number v-model="monitorOpts.maxPosts" :min="1" :max="100" />
          <span style="margin-left: 8px; color: #909399; font-size: 12px">拉取最近多少个作品</span>
        </el-form-item>
        <el-form-item label="评论上限">
          <el-input-number v-model="monitorOpts.maxCommentsPerPost" :min="20" :max="1000" :step="20" />
          <span style="margin-left: 8px; color: #909399; font-size: 12px">每条作品最多拉取评论数（每页 20 条）</span>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showMonitorOpts = false">取消</el-button>
        <el-button type="primary" @click="createMonitorTask(monitorTarget)" :loading="false">启动监控</el-button>
      </template>
    </el-dialog>

    <!-- 批量导入弹窗 -->
    <el-dialog v-model="showImportDialog" title="批量导入竞品" width="480px">
      <el-form label-width="80px">
        <el-form-item label="平台">
          <el-select v-model="importForm.platform" style="width: 100%">
            <el-option label="抖音" value="douyin" />
            <el-option label="小红书" value="xiaohongshu" />
          </el-select>
        </el-form-item>
        <el-form-item label="账号列表">
          <el-input v-model="importForm.text" type="textarea" :rows="8" placeholder="每行一个账号ID&#10;格式：账号ID 昵称(可选)&#10;例：&#10;22006317586 正熙国际&#10;MS4wLjABAAAA... 武汉某某车行" />
        </el-form-item>
        <el-form-item label="分组">
          <el-select v-model="importForm.group_name" style="width: 100%" clearable filterable allow-create placeholder="选择或输入分组">
            <el-option v-for="g in groups" :key="g" :label="g" :value="g" />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showImportDialog = false">取消</el-button>
        <el-button type="primary" @click="doImport" :loading="importing">导入</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  fetchCompetitors, createCompetitor, updateCompetitor, deleteCompetitor,
  importCompetitors, fetchCompetitorGroups, crawlRun, syncFromFeishu as apiSyncFromFeishu,
} from '../api';

const competitors = ref<any[]>([]);
const groups = ref<string[]>([]);
const loading = ref(false);
const syncing = ref(false);
const filters = ref<Record<string, string>>({});
const showDialog = ref(false);
const showImportDialog = ref(false);
const saving = ref(false);
const importing = ref(false);
const editingId = ref<number | null>(null);

const form = ref({
  platform: 'douyin',
  platform_account_id: '',
  nickname: '',
  group_name: '',
  notes: '',
});

const importForm = ref({
  platform: 'douyin',
  text: '',
  group_name: '',
});

async function loadCompetitors() {
  loading.value = true;
  try {
    const res = await fetchCompetitors(filters.value);
    competitors.value = res.data || [];
  } finally {
    loading.value = false;
  }
}

async function loadGroups() {
  const res = await fetchCompetitorGroups();
  groups.value = res.data || [];
}

function openCreateDialog() {
  editingId.value = null;
  form.value = { platform: 'douyin', platform_account_id: '', nickname: '', group_name: '', notes: '' };
  showDialog.value = true;
}

function openEditDialog(row: any) {
  editingId.value = row.id;
  form.value = {
    platform: row.platform,
    platform_account_id: row.platform_account_id,
    nickname: row.nickname || '',
    group_name: row.group_name || '',
    notes: row.notes || '',
  };
  showDialog.value = true;
}

async function saveCompetitor() {
  saving.value = true;
  try {
    if (editingId.value) {
      await updateCompetitor(editingId.value, {
        nickname: form.value.nickname,
        group_name: form.value.group_name,
        notes: form.value.notes,
      });
    } else {
      await createCompetitor(form.value);
    }
    showDialog.value = false;
    ElMessage.success(editingId.value ? '已更新' : '已添加');
    loadCompetitors();
    loadGroups();
  } finally {
    saving.value = false;
  }
}

async function doDelete(id: number) {
  await ElMessageBox.confirm('确定删除该竞品？', '确认');
  await deleteCompetitor(id);
  ElMessage.success('已删除');
  loadCompetitors();
  loadGroups();
}

async function doImport() {
  const lines = importForm.value.text.split('\n').map(s => s.trim()).filter(Boolean);
  if (!lines.length) return ElMessage.warning('请输入账号列表');
  importing.value = true;
  try {
    const items = lines.map(line => {
      const parts = line.split(/\s+/);
      return { id: parts[0], nickname: parts.slice(1).join(' ') || undefined, group_name: importForm.value.group_name || undefined };
    });
    const res = await importCompetitors({ platform: importForm.value.platform, items });
    const ok = (res.data || []).filter((r: any) => !r.error).length;
    const fail = (res.data || []).filter((r: any) => r.error).length;
    ElMessage.success(`导入完成：成功 ${ok}${fail ? `，失败 ${fail}` : ''}`);
    showImportDialog.value = false;
    importForm.value.text = '';
    loadCompetitors();
    loadGroups();
  } finally {
    importing.value = false;
  }
}

async function createMonitorTask(row: any) {
  try {
    await crawlRun({
      task_type: 'competitor_monitor',
      params: {
        platform: row.platform,
        competitor_ids: [row.platform_account_id],
        max_posts: monitorOpts.value.maxPosts,
        max_comments_per_post: monitorOpts.value.maxCommentsPerPost,
      },
    });
    ElMessage.success('监控任务已创建并启动');
    showMonitorOpts.value = false;
  } catch (e: any) {
    if (e.response?.status === 409) {
      ElMessage.warning('并发任务已满（最多 3 个），请稍后再试');
    } else {
      throw e;
    }
  }
}

const showMonitorOpts = ref(false);
const monitorOpts = ref({
  maxPosts: 20,
  maxCommentsPerPost: 300,
});
const monitorTarget = ref<any>(null);

function openMonitorOpts(row: any) {
  monitorTarget.value = row;
  monitorOpts.value = { maxPosts: 20, maxCommentsPerPost: 300 };
  showMonitorOpts.value = true;
}

async function syncFromFeishu() {
  syncing.value = true;
  try {
    const res = await apiSyncFromFeishu('competitors');
    const r = res.data.competitors;
    ElMessage.success(`已从飞书同步 ${r.synced} 条竞品（跳过 ${r.skipped} 条）`);
    loadCompetitors();
    loadGroups();
  } catch (e: any) {
    ElMessage.error(e?.response?.data?.message || '同步失败，请先在系统设置中配置飞书');
  } finally {
    syncing.value = false;
  }
}

onMounted(() => {
  loadCompetitors();
  loadGroups();
});
</script>

<style scoped>
.row-actions {
  display: inline-flex;
  flex-wrap: nowrap;
  align-items: center;
  white-space: nowrap;
}

.row-actions :deep(.el-button) {
  margin: 0;
  padding: 0 6px;
}

:deep(.col-actions .cell) {
  overflow: visible;
  white-space: nowrap;
}
</style>
