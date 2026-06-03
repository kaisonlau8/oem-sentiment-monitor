<template>
  <div>
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px">
      <div style="display: flex; align-items: baseline; gap: 12px">
        <h2 style="margin: 0">线索 / 评分</h2>
        <span style="color: #909399; font-size: 14px">共 {{ total }} 条</span>
      </div>
      <el-button plain @click="syncFromScores" :loading="syncing">从评分同步</el-button>
    </div>

    <el-form :inline="true" style="margin-bottom: 16px">
      <el-form-item label="平台">
        <el-select v-model="filters.platform" placeholder="全部" clearable style="width: 140px" @change="resetAndLoad">
          <el-option label="抖音" value="douyin" />
          <el-option label="小红书" value="xiaohongshu" />
        </el-select>
      </el-form-item>
      <el-form-item label="意向等级">
        <el-select v-model="filters.intent_level" placeholder="全部" clearable style="width: 140px" @change="resetAndLoad">
          <el-option v-for="level in INTENT_LEVELS" :key="level" :label="level" :value="level" />
        </el-select>
      </el-form-item>
      <el-form-item label="搜索">
        <el-input
          v-model="filters.keyword"
          placeholder="评论内容 / 评论者 / 判断理由"
          clearable
          style="width: 240px"
          @keyup.enter="resetAndLoad"
          @clear="resetAndLoad"
        >
          <template #append>
            <el-button @click="resetAndLoad">搜索</el-button>
          </template>
        </el-input>
      </el-form-item>
    </el-form>

    <el-table :data="leads" stripe v-loading="loading">
      <el-table-column prop="intent_level" label="意向" width="90">
        <template #default="{ row }">
          <el-tag :type="intentTagType(row.intent_level)" size="small">{{ row.intent_level || '-' }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="评论内容" min-width="220">
        <template #default="{ row }">{{ (row.raw?.comment_text || '').substring(0, 100) }}</template>
      </el-table-column>
      <el-table-column label="线索摘要" min-width="220">
        <template #default="{ row }">{{ row.raw?.lead_summary || row.raw?.score_result?.lead_summary || '-' }}</template>
      </el-table-column>
      <el-table-column prop="judgement" label="判断理由" min-width="160">
        <template #default="{ row }">{{ row.judgement || row.raw?.score_result?.reason || '-' }}</template>
      </el-table-column>
      <el-table-column prop="next_action" label="建议动作" width="160">
        <template #default="{ row }">{{ row.next_action || row.raw?.score_result?.next_action || '-' }}</template>
      </el-table-column>
      <el-table-column prop="commenter_nickname" label="评论者" width="110">
        <template #default="{ row }">{{ row.commenter_nickname || row.raw?.commenter_nickname || '-' }}</template>
      </el-table-column>
      <el-table-column label="城市" width="80">
        <template #default="{ row }">{{ displayCity(row) }}</template>
      </el-table-column>
      <el-table-column prop="platform" label="平台" width="80">
        <template #default="{ row }">{{ row.platform === 'douyin' ? '抖音' : row.platform === 'xiaohongshu' ? '小红书' : row.platform || '-' }}</template>
      </el-table-column>
      <el-table-column prop="created_at" label="时间" width="160">
        <template #default="{ row }">{{ new Date(row.created_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) }}</template>
      </el-table-column>
    </el-table>

    <el-pagination
      v-if="total > 0"
      style="margin-top: 16px; justify-content: center"
      v-model:current-page="page"
      :total="total"
      :page-size="pageSize"
      :page-sizes="[20, 50, 100]"
      layout="total, sizes, prev, pager, next, jumper"
      @size-change="onPageSizeChange"
      @current-change="loadLeads"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { ElMessage } from 'element-plus';
import { fetchLeads, backfillLeadsFromScores } from '../api';
import { INTENT_LEVELS, intentTagType } from '../utils/intent';
import { resolveLeadCity } from '../utils/display';

function displayCity(row: any) {
  return resolveLeadCity(row);
}

const leads = ref<any[]>([]);
const loading = ref(false);
const syncing = ref(false);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);
const filters = ref<Record<string, string>>({});

function buildLeadParams() {
  const params: Record<string, string> = {
    limit: String(pageSize.value),
    offset: String((page.value - 1) * pageSize.value),
  };
  if (filters.value.platform) params.platform = filters.value.platform;
  if (filters.value.intent_level) params.intent_level = filters.value.intent_level;
  if (filters.value.keyword?.trim()) params.keyword = filters.value.keyword.trim();
  return params;
}

function resetAndLoad() {
  page.value = 1;
  loadLeads();
}

function onPageSizeChange() {
  page.value = 1;
  loadLeads();
}

async function loadLeads() {
  loading.value = true;
  try {
    const res = await fetchLeads(buildLeadParams());
    leads.value = res.data.rows || [];
    total.value = res.data.total || 0;
  } finally {
    loading.value = false;
  }
}

async function syncFromScores() {
  syncing.value = true;
  try {
    const res = await backfillLeadsFromScores();
    ElMessage.success(`已同步 ${res.data.upserted} 条（跳过 ${res.data.skipped} 条）`);
    await loadLeads();
  } finally {
    syncing.value = false;
  }
}

onMounted(loadLeads);
</script>
