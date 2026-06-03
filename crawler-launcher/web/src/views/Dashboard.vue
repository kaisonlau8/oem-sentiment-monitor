<template>
  <div>
    <h2 style="margin-top: 0">总览</h2>

    <!-- 统计卡片 -->
    <div style="display: flex; gap: 16px; margin-bottom: 20px; flex-wrap: wrap">
      <el-card shadow="hover" style="flex: 1; min-width: 140px">
        <el-statistic title="今日内容" :value="overview.contents?.today ?? 0">
          <template #suffix><span style="font-size: 12px; color: #999">/ {{ overview.contents?.total ?? 0 }}</span></template>
        </el-statistic>
      </el-card>
      <el-card shadow="hover" style="flex: 1; min-width: 140px">
        <el-statistic title="今日评论" :value="overview.comments?.today ?? 0">
          <template #suffix><span style="font-size: 12px; color: #999">/ {{ overview.comments?.total ?? 0 }}</span></template>
        </el-statistic>
      </el-card>
      <el-card shadow="hover" style="flex: 1; min-width: 140px">
        <el-statistic title="线索/评分" :value="overview.leads?.total ?? 0">
          <template #suffix><span style="font-size: 12px; color: #999">今日 +{{ overview.leads?.today ?? 0 }}</span></template>
        </el-statistic>
      </el-card>
      <el-card shadow="hover" style="flex: 1; min-width: 140px">
        <el-statistic title="运行中任务" :value="overview.tasks?.running ?? 0">
          <template #suffix><span style="font-size: 12px; color: #999">/ 排队 {{ overview.tasks?.pending ?? 0 }}</span></template>
        </el-statistic>
      </el-card>
      <el-card shadow="hover" style="flex: 1; min-width: 140px">
        <el-statistic title="今日 API 调用" :value="overview.apiUsage?.today ?? 0">
          <template #suffix><span style="font-size: 12px; color: #999">/ {{ overview.apiUsage?.total ?? 0 }}</span></template>
        </el-statistic>
      </el-card>
    </div>

    <!-- 意向分布 -->
    <el-card shadow="hover" style="margin-bottom: 20px">
      <template #header>线索意向分布</template>
      <div style="display: flex; gap: 12px; flex-wrap: wrap">
        <div v-for="level in INTENT_LEVELS" :key="level" style="flex: 1; min-width: 120px; text-align: center">
          <el-tag :type="intentTagType(level)" size="large" style="width: 100%; margin-bottom: 8px">{{ level }}</el-tag>
          <div style="font-size: 24px; font-weight: 600">{{ leadIntentCounts[level] ?? 0 }}</div>
        </div>
      </div>
    </el-card>

    <!-- 趋势图 -->
    <el-card shadow="hover" style="margin-bottom: 20px">
      <template #header>7 天抓取趋势</template>
      <v-chart :option="trendOption" style="height: 300px" autoresize />
    </el-card>

    <!-- 最近评分 -->
    <el-card shadow="hover">
      <template #header>
        <span>最近 Agent 评分</span>
        <el-button text type="primary" @click="$router.push('/leads')" style="float: right">查看全部</el-button>
      </template>
      <el-table :data="recentScores" stripe size="small" v-loading="scoresLoading">
        <el-table-column prop="intent_level" label="意向" width="90">
          <template #default="{ row }">
            <el-tag :type="intentTagType(row.intent_level)" size="small">{{ row.intent_level || '-' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="comment_text" label="评论内容" min-width="200">
          <template #default="{ row }">
            {{ (row.raw?.comment_text || '').substring(0, 80) }}
          </template>
        </el-table-column>
        <el-table-column label="摘要" min-width="180">
          <template #default="{ row }">{{ (row.raw?.lead_summary || '').substring(0, 60) }}</template>
        </el-table-column>
        <el-table-column label="城市" width="80">
          <template #default="{ row }">{{ row.city || '-' }}</template>
        </el-table-column>
        <el-table-column prop="platform" label="平台" width="80">
          <template #default="{ row }">{{ row.platform === 'douyin' ? '抖音' : row.platform === 'xiaohongshu' ? '小红书' : row.platform || '-' }}</template>
        </el-table-column>
        <el-table-column prop="created_at" label="时间" width="160">
          <template #default="{ row }">{{ formatTime(row.created_at) }}</template>
        </el-table-column>
      </el-table>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, computed } from 'vue';
import VChart from 'vue-echarts';
import { use } from 'echarts/core';
import { LineChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, LegendComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { fetchOverview, fetchTrend, fetchAnnotations } from '../api';
import { INTENT_LEVELS, intentTagType, intentCountMap, mapAnnotationToLeadRow } from '../utils/intent';

use([LineChart, GridComponent, TooltipComponent, LegendComponent, CanvasRenderer]);

const overview = ref<any>({});
const trend = ref<any>({ contents: [], comments: [], leads: [] });
const recentScores = ref<any[]>([]);
const scoresLoading = ref(false);

const leadIntentCounts = computed(() => intentCountMap(overview.value.intentBreakdown?.leads || []));

const trendOption = computed(() => {
  const dates = trend.value.contents.map((d: any) => d.date);
  return {
    tooltip: { trigger: 'axis' },
    legend: { data: ['内容', '评论', '线索'] },
    xAxis: { type: 'category', data: dates },
    yAxis: { type: 'value' },
    series: [
      { name: '内容', type: 'line', data: trend.value.contents.map((d: any) => d.count), smooth: true },
      { name: '评论', type: 'line', data: trend.value.comments.map((d: any) => d.count), smooth: true },
      { name: '线索', type: 'line', data: trend.value.leads.map((d: any) => d.count), smooth: true },
    ],
  };
});

function formatTime(ts: string) {
  if (!ts) return '-';
  return new Date(ts).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
}

onMounted(async () => {
  scoresLoading.value = true;
  try {
    const [ovRes, trendRes, scoresRes] = await Promise.all([
      fetchOverview(),
      fetchTrend(7),
      fetchAnnotations({ task_type: 'comment_intent', limit: '10' }),
    ]);
    overview.value = ovRes.data;
    trend.value = trendRes.data;
    recentScores.value = (scoresRes.data.rows || []).map(mapAnnotationToLeadRow);
  } catch (e) {
    console.error('dashboard load error', e);
  } finally {
    scoresLoading.value = false;
  }
});
</script>
