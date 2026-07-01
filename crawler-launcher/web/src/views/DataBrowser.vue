<template>
  <div>
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px">
      <h2 style="margin: 0">帖子库</h2>
      <span style="color: #909399; font-size: 14px">共 {{ total }} 条</span>
    </div>

    <el-form :inline="true" style="margin-bottom: 16px">
      <el-form-item label="平台">
        <el-select v-model="filters.platform" placeholder="全部" clearable style="width: 120px" @change="resetAndLoad">
          <el-option label="抖音" value="douyin" />
          <el-option label="小红书" value="xiaohongshu" />
        </el-select>
      </el-form-item>
      <el-form-item label="类型">
        <el-select v-model="filters.content_type" placeholder="全部" clearable style="width: 120px" @change="resetAndLoad">
          <el-option label="视频" value="video" />
          <el-option label="笔记" value="note" />
          <el-option label="直播" value="live" />
        </el-select>
      </el-form-item>
      <el-form-item label="情感">
        <el-select v-model="filters.sentiment" placeholder="全部" clearable style="width: 120px" @change="resetAndLoad">
          <el-option label="正面" value="正面" />
          <el-option label="中性" value="中性" />
          <el-option label="负面" value="负面" />
        </el-select>
      </el-form-item>
      <el-form-item label="风险">
        <el-select v-model="filters.risk_level" placeholder="全部" clearable style="width: 120px" @change="resetAndLoad">
          <el-option label="高" value="高" />
          <el-option label="中" value="中" />
          <el-option label="低" value="低" />
        </el-select>
      </el-form-item>
      <el-form-item label="搜索">
        <el-input
          v-model="filters.keyword"
          placeholder="标题 / 正文 / 搜索词 / 作者"
          clearable
          style="width: 280px"
          @keyup.enter="resetAndLoad"
          @clear="resetAndLoad"
        >
          <template #append>
            <el-button @click="resetAndLoad">搜索</el-button>
          </template>
        </el-input>
      </el-form-item>
    </el-form>

    <el-table :data="items" stripe v-loading="loading" size="small">
      <el-table-column label="风险" width="70">
        <template #default="{ row }">
          <el-tag v-if="row.risk_level" :type="riskTagType(row.risk_level)" size="small">{{ row.risk_level }}</el-tag>
          <span v-else>-</span>
        </template>
      </el-table-column>
      <el-table-column label="情感" width="70">
        <template #default="{ row }">
          <el-tag v-if="row.sentiment" :type="sentimentTagType(row.sentiment)" size="small">{{ row.sentiment }}</el-tag>
          <span v-else>-</span>
        </template>
      </el-table-column>
      <el-table-column label="标题" min-width="220" show-overflow-tooltip>
        <template #default="{ row }">
          <a v-if="row.canonical_url" :href="row.canonical_url" target="_blank" rel="noopener noreferrer">
            {{ row.title || row.platform_content_id }}
          </a>
          <span v-else>{{ row.title || row.platform_content_id }}</span>
        </template>
      </el-table-column>
      <el-table-column label="摘要" min-width="220" show-overflow-tooltip>
        <template #default="{ row }">{{ row.sentiment_result?.summary || row.sentiment_summary || '-' }}</template>
      </el-table-column>
      <el-table-column label="品牌" min-width="130" show-overflow-tooltip>
        <template #default="{ row }">{{ formatArray(row.brands_mentioned) }}</template>
      </el-table-column>
      <el-table-column label="话题" min-width="130" show-overflow-tooltip>
        <template #default="{ row }">{{ formatArray(row.topics) }}</template>
      </el-table-column>
      <el-table-column label="平台" width="80">
        <template #default="{ row }">{{ platformLabel(row.platform) }}</template>
      </el-table-column>
      <el-table-column prop="content_type" label="类型" width="80" />
      <el-table-column label="作者" width="120" show-overflow-tooltip>
        <template #default="{ row }">{{ row.author_nickname || row.author_handle || '-' }}</template>
      </el-table-column>
      <el-table-column prop="source_keyword" label="搜索词" width="120" show-overflow-tooltip />
      <el-table-column label="互动" width="120">
        <template #default="{ row }">{{ metricsText(row.metrics) }}</template>
      </el-table-column>
      <el-table-column label="发布时间" width="150">
        <template #default="{ row }">{{ formatTime(row.published_at) }}</template>
      </el-table-column>
      <el-table-column label="标注时间" width="150">
        <template #default="{ row }">{{ formatTime(row.annotated_at) }}</template>
      </el-table-column>
    </el-table>

    <el-pagination
      v-if="total > 0"
      style="margin-top: 16px; justify-content: center"
      v-model:current-page="page"
      v-model:page-size="pageSize"
      :total="total"
      :page-sizes="[20, 50, 100]"
      layout="total, sizes, prev, pager, next, jumper"
      @size-change="onPageSizeChange"
      @current-change="loadData"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { fetchContents } from '../api';

const items = ref<any[]>([]);
const loading = ref(false);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);
const filters = ref({
  platform: '',
  keyword: '',
  content_type: '',
  sentiment: '',
  risk_level: '',
});

function buildParams() {
  const params: Record<string, string> = {
    limit: String(pageSize.value),
    offset: String((page.value - 1) * pageSize.value),
  };
  for (const [key, value] of Object.entries(filters.value)) {
    if (String(value || '').trim()) params[key] = String(value).trim();
  }
  return params;
}

async function loadData() {
  loading.value = true;
  try {
    const res = await fetchContents(buildParams());
    items.value = res.data.rows || [];
    total.value = res.data.total || 0;
  } finally {
    loading.value = false;
  }
}

function resetAndLoad() {
  page.value = 1;
  loadData();
}

function onPageSizeChange() {
  page.value = 1;
  loadData();
}

function sentimentTagType(value: string) {
  if (value === '正面') return 'success';
  if (value === '负面') return 'danger';
  return 'info';
}

function riskTagType(value: string) {
  if (value === '高') return 'danger';
  if (value === '中') return 'warning';
  return 'success';
}

function platformLabel(value: string) {
  if (value === 'douyin') return '抖音';
  if (value === 'xiaohongshu') return '小红书';
  return value || '-';
}

function formatArray(value: unknown) {
  return Array.isArray(value) && value.length ? value.join('、') : '-';
}

function formatTime(value: string | null | undefined) {
  if (!value) return '-';
  return new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
}

function metricsText(metrics: Record<string, unknown> | null) {
  if (!metrics || typeof metrics !== 'object') return '-';
  const like = metrics.like_count ?? metrics.digg_count ?? metrics.liked_count;
  const comment = metrics.comment_count;
  const share = metrics.share_count;
  return [
    like !== undefined ? `赞 ${like}` : '',
    comment !== undefined ? `评 ${comment}` : '',
    share !== undefined ? `转 ${share}` : '',
  ].filter(Boolean).join(' / ') || '-';
}

onMounted(loadData);
</script>
