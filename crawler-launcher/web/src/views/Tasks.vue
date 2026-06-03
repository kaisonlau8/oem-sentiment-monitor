<template>
  <div>
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px">
      <div style="display: flex; align-items: center; gap: 12px">
        <h2 style="margin: 0">爬虫任务</h2>
        <el-tag v-if="liveCount > 0" type="success" effect="plain" size="small">
          {{ liveCount }} 个任务进行中 · 自动刷新
        </el-tag>
      </div>
      <el-button type="primary" @click="showCreateDialog = true">新建任务</el-button>
    </div>

    <!-- 筛选 -->
    <el-form :inline="true" style="margin-bottom: 16px">
      <el-form-item label="状态">
        <el-select v-model="filters.status" placeholder="全部" clearable style="width: 140px" @change="resetAndLoad">
          <el-option label="待执行" value="pending" />
          <el-option label="运行中" value="running" />
          <el-option label="已完成" value="completed" />
          <el-option label="失败" value="failed" />
          <el-option label="已暂停" value="paused" />
          <el-option label="已取消" value="cancelled" />
        </el-select>
      </el-form-item>
      <el-form-item label="类型">
        <el-select v-model="filters.task_type" placeholder="全部" clearable style="width: 140px" @change="resetAndLoad">
          <el-option label="关键词搜索" value="keyword_search" />
          <el-option label="竞品监控" value="competitor_monitor" />
          <el-option label="深度抓取" value="deep_crawl" />
        </el-select>
      </el-form-item>
    </el-form>

    <!-- 任务列表 -->
    <el-table :data="tasks" stripe v-loading="loading && !silentRefresh">
      <el-table-column prop="id" label="ID" width="60" />
      <el-table-column prop="task_type" label="类型" width="120">
        <template #default="{ row }">{{ taskTypeLabel(row.task_type) }}</template>
      </el-table-column>
      <el-table-column label="进度" min-width="260">
        <template #default="{ row }">
          <TaskPipelineProgress v-if="row.pipeline" :pipeline="row.pipeline" />
          <el-tag v-else :type="statusTagType(row.status)" size="small">{{ statusLabel(row.status) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="status" label="状态" width="100">
        <template #default="{ row }">
          <el-tag :type="statusTagType(row.status)" size="small">{{ displayStatus(row) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="参数" min-width="180">
        <template #default="{ row }">{{ formatParams(row.params) }}</template>
      </el-table-column>
      <el-table-column prop="created_at" label="创建时间" width="160">
        <template #default="{ row }">{{ formatTime(row.created_at) }}</template>
      </el-table-column>
      <el-table-column label="操作" width="260" fixed="right">
        <template #default="{ row }">
          <el-button type="primary" size="small" plain @click="openDetail(row)">详情</el-button>
          <el-button v-if="row.status === 'pending'" type="success" size="small" @click="doAction(row.id, 'start')">启动</el-button>
          <el-button v-if="row.status === 'running'" type="warning" size="small" @click="doAction(row.id, 'pause')">暂停</el-button>
          <el-button v-if="row.status === 'paused'" type="success" size="small" @click="doAction(row.id, 'start')">恢复</el-button>
          <el-button v-if="['pending', 'paused', 'running'].includes(row.status)" type="danger" size="small" @click="doAction(row.id, 'cancel')">取消</el-button>
          <el-button v-if="['completed', 'failed', 'cancelled'].includes(row.status)" type="danger" size="small" plain @click="doDelete(row.id)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <!-- 任务详情抽屉 -->
    <el-drawer v-model="showDetail" :title="`任务 #${detailTask?.id ?? ''} 详情`" size="640px">
      <template v-if="detailTask">
        <TaskPipelineProgress
          v-if="detailStats?.pipeline || detailTask.pipeline"
          :pipeline="detailStats?.pipeline || detailTask.pipeline"
          show-steps
          style="margin-bottom: 16px"
        />

        <el-descriptions :column="2" border size="small" style="margin-bottom: 16px">
          <el-descriptions-item label="类型">{{ taskTypeLabel(detailTask.task_type) }}</el-descriptions-item>
          <el-descriptions-item label="状态">
            <el-tag :type="statusTagType(detailTask.status)" size="small">{{ displayStatus(detailTask) }}</el-tag>
          </el-descriptions-item>
          <el-descriptions-item label="开始时间">{{ formatTime(detailStats?.started_at) }}</el-descriptions-item>
          <el-descriptions-item label="结束时间">{{ formatTime(detailStats?.finished_at) }}</el-descriptions-item>
          <el-descriptions-item v-if="detailStats?.pipeline?.agent?.posted_leads != null" label="新增线索">
            {{ detailStats.pipeline.agent.posted_leads }}
          </el-descriptions-item>
          <el-descriptions-item v-if="detailStats?.error_message" label="错误" :span="2">
            <span style="color: #f56c6c">{{ detailStats.error_message }}</span>
          </el-descriptions-item>
          <el-descriptions-item v-if="detailStats?.pipeline?.agent?.error" label="Agent 错误" :span="2">
            <span style="color: #f56c6c">{{ detailStats.pipeline.agent.error }}</span>
          </el-descriptions-item>
        </el-descriptions>

        <el-tabs v-model="detailTab">
          <el-tab-pane label="统计" name="stats">
            <el-descriptions :column="3" border size="small">
              <el-descriptions-item v-for="(v, k) in (detailStats?.result || {})" :key="k" :label="String(k)">{{ v }}</el-descriptions-item>
            </el-descriptions>
            <el-empty v-if="!detailStats?.result || Object.keys(detailStats.result).length === 0" description="暂无统计" :image-size="60" />
          </el-tab-pane>
          <el-tab-pane label="执行日志" name="logs">
            <el-table :data="detailLogs" size="small" v-loading="logsLoading" max-height="480">
              <el-table-column prop="kind" label="类型" width="80">
                <template #default="{ row }">
                  <el-tag :type="row.kind === 'error' ? 'danger' : 'info'" size="small">{{ row.kind === 'error' ? '错误' : 'API' }}</el-tag>
                </template>
              </el-table-column>
              <el-table-column label="内容" min-width="220">
                <template #default="{ row }">
                  <template v-if="row.kind === 'api_call'">{{ row.method }} {{ row.endpoint }} → {{ row.http_status }}<span v-if="row.cached" style="color:#67c23a"> (缓存)</span></template>
                  <template v-else>[{{ row.stage }}/{{ row.error_code }}] {{ row.message }}</template>
                </template>
              </el-table-column>
              <el-table-column label="耗时" width="80">
                <template #default="{ row }">{{ row.response_ms != null ? row.response_ms + 'ms' : '-' }}</template>
              </el-table-column>
              <el-table-column label="时间" width="160">
                <template #default="{ row }">{{ formatTime(row.created_at) }}</template>
              </el-table-column>
            </el-table>
            <el-empty v-if="!logsLoading && detailLogs.length === 0" description="暂无日志" :image-size="60" />
          </el-tab-pane>
        </el-tabs>
      </template>
    </el-drawer>

    <el-pagination
      v-if="total > 0"
      style="margin-top: 16px; justify-content: center"
      v-model:current-page="page"
      :total="total"
      :page-size="pageSize"
      :page-sizes="[20, 50, 100]"
      layout="total, sizes, prev, pager, next, jumper"
      @size-change="onPageSizeChange"
      @current-change="() => loadTasks()"
    />

    <!-- 创建任务弹窗 -->
    <el-dialog v-model="showCreateDialog" title="新建任务" width="500px">
      <el-form label-width="80px">
        <el-form-item label="任务类型">
          <el-select v-model="newTask.type" style="width: 100%">
            <el-option label="关键词搜索" value="keyword_search" />
            <el-option label="竞品监控" value="competitor_monitor" />
            <el-option label="深度抓取" value="deep_crawl" />
          </el-select>
        </el-form-item>

        <template v-if="newTask.type === 'keyword_search'">
          <el-form-item label="关键词">
            <el-input v-model="newTask.keyword" placeholder="如：武汉 二手车 现车" />
          </el-form-item>
          <el-form-item label="平台">
            <el-checkbox-group v-model="newTask.platforms">
              <el-checkbox label="douyin">抖音</el-checkbox>
              <el-checkbox label="xiaohongshu">小红书</el-checkbox>
            </el-checkbox-group>
          </el-form-item>
          <el-form-item label="最大页数">
            <el-input-number v-model="newTask.maxPages" :min="1" :max="10" />
          </el-form-item>
        </template>

        <template v-if="newTask.type === 'competitor_monitor'">
          <el-form-item label="平台">
            <el-radio-group v-model="newTask.platform">
              <el-radio value="douyin">抖音</el-radio>
              <el-radio value="xiaohongshu">小红书</el-radio>
            </el-radio-group>
          </el-form-item>
          <el-form-item label="账号ID">
            <el-input v-model="newTask.competitorIds" type="textarea" :rows="3" placeholder="每行一个账号：抖音号 / sec_uid / 主页链接，或小红书 user_id" />
          </el-form-item>
          <el-form-item label="作品数">
            <el-input-number v-model="newTask.maxPosts" :min="1" :max="100" />
            <span style="margin-left: 8px; color: #909399; font-size: 12px">拉取最近多少个作品</span>
          </el-form-item>
          <el-form-item label="评论上限">
            <el-input-number v-model="newTask.maxCommentsPerPost" :min="20" :max="1000" :step="20" />
            <span style="margin-left: 8px; color: #909399; font-size: 12px">每条作品最多拉取评论数（每页 20 条）</span>
          </el-form-item>
        </template>

        <template v-if="newTask.type === 'deep_crawl'">
          <el-form-item label="平台">
            <el-radio-group v-model="newTask.platform">
              <el-radio value="douyin">抖音</el-radio>
              <el-radio value="xiaohongshu">小红书</el-radio>
            </el-radio-group>
          </el-form-item>
          <el-form-item label="目标类型">
            <el-radio-group v-model="newTask.targetType">
              <el-radio value="content">内容</el-radio>
              <el-radio value="account">账号</el-radio>
            </el-radio-group>
          </el-form-item>
          <el-form-item label="目标ID">
            <el-input v-model="newTask.targetIds" type="textarea" :rows="3" placeholder="每行一个 ID" />
          </el-form-item>
        </template>
      </el-form>

      <template #footer>
        <el-button @click="showCreateDialog = false">取消</el-button>
        <el-button type="primary" @click="createNewTask" :loading="creating">创建并启动</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { ElMessage } from 'element-plus';
import { fetchTasks, crawlRun, updateTask, deleteTask, fetchTaskLogs, fetchTaskStats } from '../api';
import TaskPipelineProgress from '../components/TaskPipelineProgress.vue';

const tasks = ref<any[]>([]);
const loading = ref(false);
const silentRefresh = ref(false);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);
const filters = ref<Record<string, string>>({});
const showCreateDialog = ref(false);
const creating = ref(false);

const showDetail = ref(false);
const detailTask = ref<any>(null);
const detailTab = ref('stats');
const detailStats = ref<any>(null);
const detailLogs = ref<any[]>([]);
const logsLoading = ref(false);

let pollTimer: ReturnType<typeof setInterval> | null = null;

const newTask = ref({
  type: 'keyword_search',
  keyword: '',
  platforms: ['douyin', 'xiaohongshu'] as string[],
  maxPages: 3,
  platform: 'douyin',
  competitorIds: '',
  maxPosts: 20,
  maxCommentsPerPost: 300,
  targetType: 'content',
  targetIds: '',
});

const liveCount = computed(() => tasks.value.filter(taskNeedsPolling).length);

function taskNeedsPolling(row: any) {
  if (!row) return false;
  if (['pending', 'running'].includes(row.status)) return true;
  return !!row.pipeline?.active;
}

function taskTypeLabel(t: string) {
  const map: Record<string, string> = { keyword_search: '关键词搜索', competitor_monitor: '竞品监控', deep_crawl: '深度抓取' };
  return map[t] || t;
}

function statusLabel(s: string) {
  const map: Record<string, string> = { pending: '待执行', running: '运行中', paused: '已暂停', completed: '已完成', failed: '失败', cancelled: '已取消' };
  return map[s] || s;
}

function displayStatus(row: any) {
  if (row.pipeline?.active && row.pipeline?.label) return row.pipeline.label;
  return statusLabel(row.status);
}

function statusTagType(s: string) {
  const map: Record<string, string> = { pending: 'info', running: 'success', paused: 'warning', completed: '', failed: 'danger', cancelled: 'info' };
  return map[s] || '';
}

function formatParams(params: any) {
  if (typeof params === 'string') params = JSON.parse(params);
  return params?.keyword || params?.competitor_ids?.join(', ') || JSON.stringify(params).substring(0, 60);
}

function formatTime(ts: string) {
  if (!ts) return '-';
  return new Date(ts).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
}

function buildTaskParams() {
  const params: Record<string, string> = {
    limit: String(pageSize.value),
    offset: String((page.value - 1) * pageSize.value),
  };
  if (filters.value.status) params.status = filters.value.status;
  if (filters.value.task_type) params.task_type = filters.value.task_type;
  return params;
}

function resetAndLoad() {
  page.value = 1;
  loadTasks();
}

function onPageSizeChange() {
  page.value = 1;
  loadTasks();
}

async function loadTasks(silent = false) {
  silentRefresh.value = silent;
  if (!silent) loading.value = true;
  try {
    const res = await fetchTasks(buildTaskParams());
    tasks.value = res.data.rows || [];
    total.value = res.data.total || 0;
  } finally {
    if (!silent) loading.value = false;
    silentRefresh.value = false;
  }
}

async function refreshDetailIfOpen() {
  if (!showDetail.value || !detailTask.value) return;
  const updated = tasks.value.find((t) => t.id === detailTask.value.id);
  if (updated) detailTask.value = updated;
  try {
    const [statsRes, logsRes] = await Promise.all([
      fetchTaskStats(detailTask.value.id),
      fetchTaskLogs(detailTask.value.id),
    ]);
    detailStats.value = statsRes.data;
    detailLogs.value = logsRes.data.rows || [];
  } catch (e) {
    console.error('refresh detail error', e);
  }
}

function startPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(async () => {
    const shouldPoll = tasks.value.some(taskNeedsPolling)
      || (showDetail.value && detailTask.value && taskNeedsPolling(detailTask.value));
    if (!shouldPoll) return;
    await loadTasks(true);
    await refreshDetailIfOpen();
  }, 2500);
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

async function doAction(id: number, action: string) {
  await updateTask(id, action);
  ElMessage.success(`${action} 任务成功`);
  loadTasks();
}

async function doDelete(id: number) {
  await deleteTask(id);
  ElMessage.success('已删除');
  loadTasks();
}

async function openDetail(row: any) {
  detailTask.value = row;
  detailTab.value = 'stats';
  detailStats.value = null;
  detailLogs.value = [];
  showDetail.value = true;
  logsLoading.value = true;
  try {
    const [statsRes, logsRes] = await Promise.all([fetchTaskStats(row.id), fetchTaskLogs(row.id)]);
    detailStats.value = statsRes.data;
    detailLogs.value = logsRes.data.rows || [];
  } catch (e) {
    console.error('load task detail error', e);
  } finally {
    logsLoading.value = false;
  }
}

async function createNewTask() {
  creating.value = true;
  try {
    let params: Record<string, any> = {};
    if (newTask.value.type === 'keyword_search') {
      params = { keyword: newTask.value.keyword, platforms: newTask.value.platforms, max_pages: newTask.value.maxPages };
    } else if (newTask.value.type === 'competitor_monitor') {
      params = {
        platform: newTask.value.platform,
        competitor_ids: newTask.value.competitorIds.split('\n').map(s => s.trim()).filter(Boolean),
        max_posts: newTask.value.maxPosts,
        max_comments_per_post: newTask.value.maxCommentsPerPost,
      };
    } else if (newTask.value.type === 'deep_crawl') {
      params = { platform: newTask.value.platform, target_type: newTask.value.targetType, target_ids: newTask.value.targetIds.split('\n').map(s => s.trim()).filter(Boolean) };
    }
    await crawlRun({ task_type: newTask.value.type, params });
    showCreateDialog.value = false;
    ElMessage.success('任务已创建并启动');
    loadTasks();
  } catch (e: any) {
    if (e.response?.status === 409) {
      ElMessage.warning('并发任务已满（最多 3 个），请稍后再试');
    } else {
      throw e;
    }
  } finally {
    creating.value = false;
  }
}

onMounted(() => {
  loadTasks();
  startPolling();
});

onUnmounted(stopPolling);
</script>
