<template>
  <div>
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px">
      <h2 style="margin: 0">定时任务</h2>
      <el-button type="primary" @click="openCreateDialog">新建定时任务</el-button>
    </div>

    <!-- 定时任务列表 -->
    <el-table :data="schedules" stripe v-loading="loading">
      <el-table-column prop="name" label="名称" min-width="140" />
      <el-table-column prop="cron" label="Cron" width="140" />
      <el-table-column label="任务类型" width="120">
        <template #default="{ row }">{{ taskTypeLabel((typeof row.task_template === 'string' ? JSON.parse(row.task_template) : row.task_template)?.task_type) }}</template>
      </el-table-column>
      <el-table-column label="任务参数" min-width="200" show-overflow-tooltip>
        <template #default="{ row }">{{ formatTemplate(row.task_template) }}</template>
      </el-table-column>
      <el-table-column label="状态" width="100">
        <template #default="{ row }">
          <el-switch :model-value="row.enabled" @change="doToggle(row)" active-text="启用" inactive-text="禁用" />
        </template>
      </el-table-column>
      <el-table-column prop="last_run_at" label="上次执行" width="160">
        <template #default="{ row }">{{ row.last_run_at ? new Date(row.last_run_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '-' }}</template>
      </el-table-column>
      <el-table-column prop="next_run_at" label="下次执行" width="160">
        <template #default="{ row }">{{ row.next_run_at ? new Date(row.next_run_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '-' }}</template>
      </el-table-column>
      <el-table-column label="操作" width="150" fixed="right">
        <template #default="{ row }">
          <el-button size="small" @click="openEditDialog(row)">编辑</el-button>
          <el-button type="danger" size="small" plain @click="doDelete(row.id)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <!-- 新增/编辑弹窗 -->
    <el-dialog v-model="showDialog" :title="editingId ? '编辑定时任务' : '新建定时任务'" width="520px">
      <el-form label-width="100px">
        <el-form-item label="名称">
          <el-input v-model="form.name" placeholder="如：每日竞品监控" />
        </el-form-item>
        <el-form-item label="Cron 表达式">
          <el-input v-model="form.cron" placeholder="如：0 9 * * *（每天 9:00）" />
          <div style="margin-top: 4px; font-size: 12px; color: #909399">
            {{ cronDescription }}
          </div>
        </el-form-item>
        <el-form-item label="任务类型">
          <el-select v-model="form.task_type" style="width: 100%">
            <el-option label="关键词搜索" value="keyword_search" />
            <el-option label="竞品监控" value="competitor_monitor" />
            <el-option label="深度抓取" value="deep_crawl" />
          </el-select>
        </el-form-item>

        <template v-if="form.task_type === 'keyword_search'">
          <el-form-item label="关键词">
            <el-input v-model="form.keyword" placeholder="如：武汉 二手车 现车" />
          </el-form-item>
          <el-form-item label="平台">
            <el-checkbox-group v-model="form.platforms">
              <el-checkbox label="douyin">抖音</el-checkbox>
              <el-checkbox label="xiaohongshu">小红书</el-checkbox>
            </el-checkbox-group>
          </el-form-item>
          <el-form-item label="最大页数">
            <el-input-number v-model="form.maxPages" :min="1" :max="10" />
          </el-form-item>
        </template>

        <template v-if="form.task_type === 'competitor_monitor'">
          <el-form-item label="平台">
            <el-radio-group v-model="form.platform">
              <el-radio value="douyin">抖音</el-radio>
              <el-radio value="xiaohongshu">小红书</el-radio>
            </el-radio-group>
          </el-form-item>
          <el-form-item label="账号ID">
            <el-input v-model="form.competitorIds" type="textarea" :rows="3" placeholder="每行一个账号：抖音号 / sec_uid / 主页链接，或小红书 user_id" />
          </el-form-item>
        </template>

        <template v-if="form.task_type === 'deep_crawl'">
          <el-form-item label="平台">
            <el-radio-group v-model="form.platform">
              <el-radio value="douyin">抖音</el-radio>
              <el-radio value="xiaohongshu">小红书</el-radio>
            </el-radio-group>
          </el-form-item>
          <el-form-item label="目标类型">
            <el-radio-group v-model="form.targetType">
              <el-radio value="content">内容</el-radio>
              <el-radio value="account">账号</el-radio>
            </el-radio-group>
          </el-form-item>
          <el-form-item label="目标ID">
            <el-input v-model="form.targetIds" type="textarea" :rows="3" placeholder="每行一个 ID" />
          </el-form-item>
        </template>
      </el-form>
      <template #footer>
        <el-button @click="showDialog = false">取消</el-button>
        <el-button type="primary" @click="saveSchedule" :loading="saving">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { fetchSchedules, createSchedule, updateSchedule, deleteSchedule, toggleSchedule } from '../api';

const schedules = ref<any[]>([]);
const loading = ref(false);
const showDialog = ref(false);
const saving = ref(false);
const editingId = ref<number | null>(null);

const form = ref({
  name: '',
  cron: '0 9 * * *',
  task_type: 'keyword_search',
  keyword: '',
  platforms: ['douyin', 'xiaohongshu'] as string[],
  maxPages: 3,
  platform: 'douyin',
  competitorIds: '',
  targetType: 'content',
  targetIds: '',
});

function taskTypeLabel(t: string) {
  const map: Record<string, string> = { keyword_search: '关键词搜索', competitor_monitor: '竞品监控', deep_crawl: '深度抓取' };
  return map[t] || t || '-';
}

function formatTemplate(tpl: any) {
  const obj = typeof tpl === 'string' ? JSON.parse(tpl) : tpl;
  if (!obj) return '-';
  const p = obj.params || {};
  return p.keyword || p.competitor_ids?.join(', ') || JSON.stringify(p).substring(0, 60);
}

const cronDescription = computed(() => {
  const parts = form.value.cron.trim().split(/\s+/);
  if (parts.length !== 5) return '格式：分 时 日 月 周';
  const [min, hour, dom, mon, dow] = parts;
  if (min === '0' && hour !== '*' && dom === '*' && mon === '*' && dow === '*') return `每天 ${hour}:00 执行`;
  if (min === '0' && hour !== '*' && dom === '*' && mon === '*' && dow === '1-5') return `工作日 ${hour}:00 执行`;
  if (min === '*/30' && hour === '*' && dom === '*' && mon === '*' && dow === '*') return '每 30 分钟执行';
  if (min.startsWith('*/') && hour === '*' && dom === '*' && mon === '*' && dow === '*') return `每 ${min.slice(2)} 分钟执行`;
  return `Cron: ${form.value.cron}`;
});

async function loadSchedules() {
  loading.value = true;
  try {
    const res = await fetchSchedules();
    schedules.value = res.data || [];
  } finally {
    loading.value = false;
  }
}

function openCreateDialog() {
  editingId.value = null;
  form.value = {
    name: '', cron: '0 9 * * *', task_type: 'keyword_search',
    keyword: '', platforms: ['douyin', 'xiaohongshu'], maxPages: 3,
    platform: 'douyin', competitorIds: '', targetType: 'content', targetIds: '',
  };
  showDialog.value = true;
}

function openEditDialog(row: any) {
  editingId.value = row.id;
  const tpl = typeof row.task_template === 'string' ? JSON.parse(row.task_template) : row.task_template;
  const params = tpl?.params || {};
  form.value = {
    name: row.name,
    cron: row.cron,
    task_type: tpl?.task_type || 'keyword_search',
    keyword: params.keyword || '',
    platforms: params.platforms || ['douyin', 'xiaohongshu'],
    maxPages: params.max_pages ?? 3,
    platform: params.platform || 'douyin',
    competitorIds: (params.competitor_ids || []).join('\n'),
    targetType: params.target_type || 'content',
    targetIds: (params.target_ids || []).join('\n'),
  };
  showDialog.value = true;
}

function buildTaskTemplate() {
  let params: Record<string, any> = {};
  if (form.value.task_type === 'keyword_search') {
    params = { keyword: form.value.keyword, platforms: form.value.platforms, max_pages: form.value.maxPages };
  } else if (form.value.task_type === 'competitor_monitor') {
    params = { platform: form.value.platform, competitor_ids: form.value.competitorIds.split('\n').map(s => s.trim()).filter(Boolean) };
  } else if (form.value.task_type === 'deep_crawl') {
    params = { platform: form.value.platform, target_type: form.value.targetType, target_ids: form.value.targetIds.split('\n').map(s => s.trim()).filter(Boolean) };
  }
  return { task_type: form.value.task_type, params };
}

async function saveSchedule() {
  if (!form.value.name.trim()) return ElMessage.warning('请输入名称');
  if (!form.value.cron.trim()) return ElMessage.warning('请输入 Cron 表达式');
  saving.value = true;
  try {
    const template = buildTaskTemplate();
    if (editingId.value) {
      await updateSchedule(editingId.value, { name: form.value.name, cron: form.value.cron, task_template: template });
    } else {
      await createSchedule({ name: form.value.name, cron: form.value.cron, enabled: true, task_template: template });
    }
    showDialog.value = false;
    ElMessage.success(editingId.value ? '已更新' : '已创建');
    loadSchedules();
  } finally {
    saving.value = false;
  }
}

async function doToggle(row: any) {
  await toggleSchedule(row.id);
  ElMessage.success(row.enabled ? '已禁用' : '已启用');
  loadSchedules();
}

async function doDelete(id: number) {
  await ElMessageBox.confirm('确定删除该定时任务？', '确认');
  await deleteSchedule(id);
  ElMessage.success('已删除');
  loadSchedules();
}

onMounted(loadSchedules);
</script>
