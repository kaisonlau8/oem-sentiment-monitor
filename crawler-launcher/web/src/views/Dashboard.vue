<template>
  <div>
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px">
      <h2 style="margin: 0">舆情总览</h2>
      <el-button type="primary" plain @click="$router.push('/data')">打开帖子库</el-button>
    </div>

    <div style="display: flex; gap: 16px; margin-bottom: 20px; flex-wrap: wrap">
      <el-card shadow="hover" style="flex: 1; min-width: 150px">
        <el-statistic title="今日新增帖子" :value="stats.contents?.today ?? 0">
          <template #suffix><span style="font-size: 12px; color: #999">/ {{ stats.contents?.total ?? 0 }}</span></template>
        </el-statistic>
      </el-card>
      <el-card shadow="hover" style="flex: 1; min-width: 150px">
        <el-statistic title="已标注帖子" :value="stats.annotated?.total ?? 0" />
      </el-card>
      <el-card shadow="hover" style="flex: 1; min-width: 150px">
        <el-statistic title="高风险帖子" :value="riskCount('高')" />
      </el-card>
      <el-card shadow="hover" style="flex: 1; min-width: 150px">
        <el-statistic title="负面帖子" :value="sentimentCount('负面')" />
      </el-card>
    </div>

    <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 16px; margin-bottom: 20px">
      <el-card shadow="hover">
        <template #header>情感分布</template>
        <div style="display: flex; gap: 12px">
          <div v-for="item in sentimentCards" :key="item.name" style="flex: 1; text-align: center">
            <el-tag :type="item.type" size="large" style="width: 100%; margin-bottom: 8px">{{ item.name }}</el-tag>
            <div style="font-size: 24px; font-weight: 600">{{ item.count }}</div>
          </div>
        </div>
      </el-card>

      <el-card shadow="hover">
        <template #header>风险等级</template>
        <div style="display: flex; gap: 12px">
          <div v-for="item in riskCards" :key="item.name" style="flex: 1; text-align: center">
            <el-tag :type="item.type" size="large" style="width: 100%; margin-bottom: 8px">{{ item.name }}</el-tag>
            <div style="font-size: 24px; font-weight: 600">{{ item.count }}</div>
          </div>
        </div>
      </el-card>
    </div>

    <el-card shadow="hover" style="margin-bottom: 20px">
      <template #header>7 天声量趋势</template>
      <v-chart :option="trendOption" style="height: 300px" autoresize />
    </el-card>

    <div style="display: grid; grid-template-columns: minmax(0, 2fr) minmax(320px, 1fr); gap: 16px">
      <el-card shadow="hover">
        <template #header>
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap">
            <div>
              <div style="font-weight: 600">风险帖子关注</div>
              <div style="font-size: 12px; color: #909399; margin-top: 4px">
                按互动量排序；当前已标注 {{ stats.annotated?.total ?? 0 }} 篇，其中高风险 {{ riskCount('高') }} 篇、中风险 {{ riskCount('中') }} 篇
              </div>
            </div>
            <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 8px">
              <el-radio-group v-model="riskTab" size="small">
                <el-radio-button value="high">高风险 ({{ riskListCount('high') }})</el-radio-button>
                <el-radio-button value="medium">中风险 ({{ riskListCount('medium') }})</el-radio-button>
              </el-radio-group>
              <el-radio-group v-model="riskDongfengFilter" size="small">
                <el-radio-button value="all">全部品牌</el-radio-button>
                <el-radio-button value="dongfeng">仅东风系 ({{ riskDongfengCount }})</el-radio-button>
              </el-radio-group>
            </div>
          </div>
        </template>
        <el-table :data="activeRiskPosts" stripe size="small" v-loading="loading">
          <el-table-column label="风险" width="70">
            <template #default="{ row }">
              <el-tag :type="row.result?.risk_level === '高' ? 'danger' : 'warning'" size="small">
                {{ row.result?.risk_level || '-' }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="情感" width="70">
            <template #default="{ row }">
              <el-tag :type="sentimentTagType(row.result?.sentiment)" size="small">{{ row.result?.sentiment || '-' }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="标题" min-width="220" show-overflow-tooltip>
            <template #default="{ row }">
              <a v-if="row.canonical_url" :href="row.canonical_url" target="_blank" rel="noopener noreferrer">{{ row.title || row.platform_content_id }}</a>
              <span v-else>{{ row.title || row.platform_content_id }}</span>
            </template>
          </el-table-column>
          <el-table-column label="品牌" min-width="140">
            <template #default="{ row }">
              <div style="display: flex; align-items: center; gap: 4px; flex-wrap: wrap">
                <span>{{ formatArray(row.result?.brands_mentioned) }}</span>
                <el-tag v-if="row.is_dongfeng_post" type="warning" size="small" effect="plain">东风系</el-tag>
              </div>
            </template>
          </el-table-column>
          <el-table-column label="摘要" min-width="220" show-overflow-tooltip>
            <template #default="{ row }">{{ row.result?.summary || row.summary || '-' }}</template>
          </el-table-column>
          <el-table-column label="平台" width="80">
            <template #default="{ row }">{{ platformLabel(row.platform) }}</template>
          </el-table-column>
          <el-table-column label="时间" width="150">
            <template #default="{ row }">{{ formatTime(row.published_at || row.first_seen_at) }}</template>
          </el-table-column>
        </el-table>
        <el-empty
          v-if="!loading && !activeRiskPosts.length"
          :description="riskEmptyDescription"
          :image-size="72"
        />
      </el-card>

      <el-card shadow="hover">
        <template #header>
          <div>
            <div style="font-weight: 600">品牌声量分析</div>
            <div style="font-size: 12px; color: #909399; margin-top: 4px">
              统计帖子中被提及的品牌及情感、风险分布
            </div>
          </div>
        </template>
        <div v-if="brandSummary" style="display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 16px">
          <el-tag type="info" effect="plain">{{ brandSummary.brandCount }} 个品牌</el-tag>
          <el-tag type="info" effect="plain">{{ brandSummary.totalMentions }} 次提及</el-tag>
          <el-tag type="info" effect="plain">覆盖 {{ brandSummary.coveredPosts }} 篇帖子</el-tag>
          <el-tag type="warning" effect="plain">东风系 {{ dongfengBrandCount }} 个</el-tag>
          <el-tag effect="plain">竞品 {{ competitorBrandCount }} 个</el-tag>
        </div>
        <div v-if="!stats.brandVolume?.length" style="color: #909399">暂无品牌标注，请先完成帖子情感分析</div>
        <div v-for="item in stats.brandVolume || []" :key="item.brand" class="brand-row">
          <div class="brand-row__head">
            <div style="display: flex; align-items: center; gap: 6px; min-width: 0">
              <span class="brand-row__name">{{ item.brand }}</span>
              <el-tag v-if="item.is_dongfeng_brand" type="warning" size="small" effect="plain">东风系</el-tag>
              <el-tag v-else-if="item.is_competitor_brand" type="info" size="small" effect="plain">竞品</el-tag>
            </div>
            <div class="brand-row__meta">
              <strong>{{ item.post_count }}</strong>
              <span>篇 · {{ item.share_pct ?? 0 }}%</span>
            </div>
          </div>
          <el-progress
            :percentage="brandSharePercentage(item.share_pct)"
            :color="brandProgressColor(item)"
            :stroke-width="8"
            :show-text="false"
          />
          <div class="brand-row__stats">
            <span class="stat-positive">正 {{ item.positive_count ?? 0 }}</span>
            <span class="stat-neutral">中 {{ item.neutral_count ?? 0 }}</span>
            <span class="stat-negative">负 {{ item.negative_count ?? 0 }}</span>
            <span v-if="item.high_risk_count > 0" class="stat-danger">高风险 {{ item.high_risk_count }}</span>
            <span v-if="item.medium_risk_count > 0" class="stat-warning">中风险 {{ item.medium_risk_count }}</span>
            <span v-if="item.escalation_count > 0" class="stat-danger">需升级 {{ item.escalation_count }}</span>
          </div>
        </div>
      </el-card>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import VChart from 'vue-echarts';
import { use } from 'echarts/core';
import { LineChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, LegendComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { fetchSentimentStats } from '../api';

use([LineChart, GridComponent, TooltipComponent, LegendComponent, CanvasRenderer]);

const stats = ref<any>({});
const loading = ref(false);
const riskTab = ref<'high' | 'medium'>('high');
const riskDongfengFilter = ref<'all' | 'dongfeng'>('all');

function countBy(list: any[] | undefined, key: string, value: string) {
  const row = (list || []).find((item) => item[key] === value);
  return row?.count ?? 0;
}

function sentimentCount(value: string) {
  return countBy(stats.value.sentimentBreakdown, 'sentiment', value);
}

function riskCount(value: string) {
  return countBy(stats.value.riskBreakdown, 'risk_level', value);
}

const sentimentCards = computed(() => [
  { name: '正面', type: 'success' as const, count: sentimentCount('正面') },
  { name: '中性', type: 'info' as const, count: sentimentCount('中性') },
  { name: '负面', type: 'danger' as const, count: sentimentCount('负面') },
]);

const riskCards = computed(() => [
  { name: '高', type: 'danger' as const, count: riskCount('高') },
  { name: '中', type: 'warning' as const, count: riskCount('中') },
  { name: '低', type: 'success' as const, count: riskCount('低') },
]);

function currentRiskSource() {
  return riskTab.value === 'high'
    ? (stats.value.highRiskTop || [])
    : (stats.value.mediumRiskTop || []);
}

function riskListCount(tab: 'high' | 'medium') {
  const list = tab === 'high' ? (stats.value.highRiskTop || []) : (stats.value.mediumRiskTop || []);
  if (riskDongfengFilter.value === 'dongfeng') {
    return list.filter((row: any) => row.is_dongfeng_post).length;
  }
  return list.length;
}

const riskDongfengCount = computed(() => (
  currentRiskSource().filter((row: any) => row.is_dongfeng_post).length
));

const activeRiskPosts = computed(() => {
  const list = currentRiskSource();
  if (riskDongfengFilter.value === 'dongfeng') {
    return list.filter((row: any) => row.is_dongfeng_post);
  }
  return list;
});

const riskEmptyDescription = computed(() => {
  if (riskDongfengFilter.value === 'dongfeng') {
    return riskTab.value === 'high'
      ? '当前高风险列表中暂无东风系帖子，可切换中风险或查看全部'
      : '当前中风险列表中暂无东风系帖子，可切换高风险或查看全部';
  }
  return riskTab.value === 'high'
    ? '暂无高风险帖子，可切换查看中风险'
    : '暂无中风险帖子';
});

const brandSummary = computed(() => {
  const meta = stats.value.brandVolumeMeta;
  if (!meta?.brandCount) return null;
  return meta;
});

const dongfengBrandCount = computed(() => (
  (stats.value.brandVolume || []).filter((item: any) => item.is_dongfeng_brand).length
));

const competitorBrandCount = computed(() => (
  (stats.value.brandVolume || []).filter((item: any) => item.is_competitor_brand).length
));

const trendOption = computed(() => {
  const trend = stats.value.trend || [];
  return {
    tooltip: { trigger: 'axis' },
    legend: { data: ['帖子', '负面', '高风险'] },
    xAxis: { type: 'category', data: trend.map((d: any) => d.date) },
    yAxis: { type: 'value' },
    series: [
      { name: '帖子', type: 'line', data: trend.map((d: any) => d.posts), smooth: true },
      { name: '负面', type: 'line', data: trend.map((d: any) => d.negative_posts), smooth: true },
      { name: '高风险', type: 'line', data: trend.map((d: any) => d.high_risk_posts), smooth: true },
    ],
  };
});

function brandSharePercentage(sharePct: number | string | null | undefined) {
  const value = Number(sharePct ?? 0);
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
}

function brandProgressColor(item: any) {
  const negative = Number(item.negative_count ?? 0);
  const total = Number(item.post_count ?? item.mention_count ?? 0);
  if (total > 0 && negative / total >= 0.5) return '#f56c6c';
  if (Number(item.high_risk_count ?? 0) > 0) return '#e6a23c';
  return '#409eff';
}

function sentimentTagType(value: string) {
  if (value === '正面') return 'success';
  if (value === '负面') return 'danger';
  return 'info';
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

async function loadStats() {
  loading.value = true;
  try {
    const res = await fetchSentimentStats(7);
    stats.value = res.data || {};
  } finally {
    loading.value = false;
  }
}

onMounted(loadStats);
</script>

<style scoped>
.brand-row {
  margin-bottom: 16px;
  padding-bottom: 14px;
  border-bottom: 1px solid #f0f2f5;
}

.brand-row:last-child {
  margin-bottom: 0;
  padding-bottom: 0;
  border-bottom: none;
}

.brand-row__head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  margin-bottom: 8px;
}

.brand-row__name {
  font-weight: 600;
  color: #303133;
}

.brand-row__meta {
  font-size: 12px;
  color: #909399;
  white-space: nowrap;
}

.brand-row__meta strong {
  color: #303133;
  font-size: 16px;
  margin-right: 2px;
}

.brand-row__stats {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
  font-size: 12px;
}

.stat-positive { color: #67c23a; }
.stat-neutral { color: #909399; }
.stat-negative { color: #f56c6c; }
.stat-danger { color: #f56c6c; font-weight: 600; }
.stat-warning { color: #e6a23c; }
</style>
