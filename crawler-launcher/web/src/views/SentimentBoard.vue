<template>
  <div class="board" v-loading="loading">
    <!-- 顶部标题栏 -->
    <header class="board-header">
      <div class="board-title">
        <SkyeyeLogo class="board-title__logo-mark" />
        <div class="board-title__text">
          <span class="board-title__main">东风天眼</span>
          <span class="board-title__sub">舆情看板</span>
        </div>
      </div>
      <div class="board-header__right">
        <el-radio-group v-model="days" size="small" @change="loadAll">
          <el-radio-button :value="7">近7天</el-radio-button>
          <el-radio-button :value="14">近14天</el-radio-button>
          <el-radio-button :value="30">近30天</el-radio-button>
        </el-radio-group>
        <el-button size="small" :icon="Refresh" circle @click="loadAll" />
        <span class="board-header__time">{{ currentTime }}</span>
      </div>
    </header>

    <!-- KPI 行 -->
    <section class="kpi-row">
      <div v-for="item in kpiCards" :key="item.key" class="kpi-card" :class="item.cls">
        <div class="kpi-card__label">{{ item.label }}</div>
        <div class="kpi-card__value">{{ item.value }}<span v-if="item.sub" class="kpi-card__sub">{{ item.sub }}</span></div>
        <div v-if="item.hint" class="kpi-card__hint">{{ item.hint }}</div>
      </div>
    </section>

    <!-- 传播力行 -->
    <section class="engagement-row" v-if="stats.engagementSummary">
      <div v-for="item in engagementCards" :key="item.key" class="engagement-card">
        <span class="engagement-card__label">{{ item.label }}</span>
        <span class="engagement-card__value">{{ item.value }}</span>
      </div>
    </section>

    <!-- 图表行 1：情感 / 风险 / 平台 -->
    <section class="chart-row chart-row--3">
      <div class="panel">
        <div class="panel__title">情感分布</div>
        <v-chart :option="sentimentPieOption" class="panel__chart" autoresize />
      </div>
      <div class="panel">
        <div class="panel__title">风险等级</div>
        <v-chart :option="riskPieOption" class="panel__chart" autoresize />
      </div>
      <div class="panel">
        <div class="panel__title">平台分布</div>
        <v-chart :option="platformOption" class="panel__chart" autoresize />
      </div>
    </section>

    <!-- 图表行 2：声量趋势 + 情感权重雷达 -->
    <section class="chart-row chart-row--2">
      <div class="panel">
        <div class="panel__title">声量趋势</div>
        <v-chart :option="trendOption" class="panel__chart" autoresize />
      </div>
      <div class="panel">
        <div class="panel__title">情感权重分析</div>
        <v-chart :option="weightRadarOption" class="panel__chart" autoresize />
      </div>
    </section>

    <!-- 图表行 3：东风系 vs 竞品对比 + 话题分布 -->
    <section class="chart-row chart-row--2">
      <div class="panel">
        <div class="panel__title">东风系 vs 竞品</div>
        <v-chart :option="groupCompareOption" class="panel__chart" autoresize />
      </div>
      <div class="panel">
        <div class="panel__title">话题分布</div>
        <v-chart :option="topicOption" class="panel__chart" autoresize />
      </div>
    </section>

    <!-- 图表行 4：地域分布 + 内容类型分布 -->
    <section class="chart-row chart-row--2">
      <div class="panel">
        <div class="panel__title">地域分布</div>
        <v-chart :option="regionOption" class="panel__chart" autoresize />
      </div>
      <div class="panel">
        <div class="panel__title">内容类型分布</div>
        <v-chart :option="contentTypeOption" class="panel__chart" autoresize />
      </div>
    </section>

    <!-- 品牌风险矩阵 -->
    <section class="chart-row chart-row--1" v-if="brandData?.brandRiskMatrix?.length">
      <div class="panel">
        <div class="panel__title">品牌风险矩阵 <span class="panel__sub">Top20 品牌 × 风险/情感分布</span></div>
        <v-chart :option="brandMatrixOption" class="panel__chart panel__chart--wide" autoresize />
      </div>
    </section>

    <!-- 品牌洞察 -->
    <section class="chart-row chart-row--1" v-if="insights?.length">
      <div class="panel">
        <div class="panel__title">
          品牌 AI 洞察
          <span class="panel__sub">{{ insights.length }} 个品牌 · 点击刷新生成最新洞察</span>
          <el-button size="small" type="primary" plain @click="loadInsights">刷新洞察</el-button>
        </div>
        <div class="insight-grid">
          <div v-for="item in insights" :key="item.brand" class="insight-card" :class="healthClass(item.result?.health_label)">
            <div class="insight-card__head">
              <span class="insight-card__brand">{{ item.brand }}</span>
              <span class="insight-card__score">{{ item.result?.health_score }}</span>
              <span class="insight-card__label" :class="healthClass(item.result?.health_label)">{{ item.result?.health_label }}</span>
            </div>
            <div class="insight-card__summary">{{ item.result?.summary }}</div>
            <div class="insight-card__section" v-if="item.result?.strengths?.length">
              <span class="insight-card__section-title s-pos">优势</span>
              <span v-for="s in item.result.strengths" :key="s" class="insight-tag s-pos">{{ s }}</span>
            </div>
            <div class="insight-card__section" v-if="item.result?.risks?.length">
              <span class="insight-card__section-title s-neg">风险</span>
              <span v-for="r in item.result.risks" :key="r" class="insight-tag s-neg">{{ r }}</span>
            </div>
            <div class="insight-card__recommend" v-if="item.result?.recommendation">{{ item.result.recommendation }}</div>
          </div>
        </div>
      </div>
    </section>

    <!-- 品牌声量分析 -->
    <section class="chart-row chart-row--1">
      <div class="panel panel--scroll">
        <div class="panel__title">
          品牌声量分析
          <span class="panel__sub">{{ brandSummary }}</span>
        </div>
        <div class="brand-list">
          <div v-for="item in stats.brandVolume || []" :key="item.brand" class="brand-item">
            <div class="brand-item__head">
              <span class="brand-item__name">
                {{ item.brand }}
                <el-tag v-if="item.is_dongfeng_brand" size="small" effect="dark" class="tag-dongfeng">东风系</el-tag>
                <el-tag v-else-if="item.is_competitor_brand" size="small" effect="dark" class="tag-competitor">竞品</el-tag>
              </span>
              <span class="brand-item__count">{{ item.post_count }}篇 · {{ item.share_pct ?? 0 }}%</span>
            </div>
            <el-progress :percentage="brandSharePercentage(item.share_pct)" :color="brandProgressColor(item)" :stroke-width="6" :show-text="false" />
            <div class="brand-item__stats">
              <span class="s-pos">正 {{ item.positive_count ?? 0 }}</span>
              <span class="s-neu">中 {{ item.neutral_count ?? 0 }}</span>
              <span class="s-neg">负 {{ item.negative_count ?? 0 }}</span>
              <span v-if="item.high_risk_count > 0" class="s-danger">高风险 {{ item.high_risk_count }}</span>
              <span v-if="item.escalation_count > 0" class="s-warning">需升级 {{ item.escalation_count }}</span>
            </div>
          </div>
          <el-empty v-if="!stats.brandVolume?.length" description="暂无品牌标注" :image-size="60" />
        </div>
      </div>
    </section>

    <!-- 风险预警 + 热门帖子 -->
    <section class="chart-row chart-row--2">
      <div class="panel">
        <div class="panel__title">
          <div class="panel__title-left">
            风险预警
            <span class="panel__sub">已标注 {{ stats.annotated?.total ?? 0 }} 篇</span>
          </div>
          <div class="panel__filters">
            <el-radio-group v-model="riskTab" size="small">
              <el-radio-button value="high">高 ({{ riskListCount('high') }})</el-radio-button>
              <el-radio-button value="medium">中 ({{ riskListCount('medium') }})</el-radio-button>
            </el-radio-group>
            <el-radio-group v-model="riskDongfengFilter" size="small">
              <el-radio-button value="all">全部</el-radio-button>
              <el-radio-button value="dongfeng">东风系</el-radio-button>
            </el-radio-group>
          </div>
        </div>
        <div class="table-wrap">
          <el-table :data="activeRiskPosts" size="small" stripe class="board-table">
            <el-table-column label="风险" width="64">
              <template #default="{ row }">
                <span class="risk-badge" :class="row.result?.risk_level === '高' ? 'risk-badge--high' : 'risk-badge--mid'">{{ row.result?.risk_level || '-' }}</span>
              </template>
            </el-table-column>
            <el-table-column label="情感" width="64">
              <template #default="{ row }"><span class="sentiment-dot" :class="sentimentClass(row.result?.sentiment)"></span>{{ row.result?.sentiment || '-' }}</template>
            </el-table-column>
            <el-table-column label="标题" min-width="200" show-overflow-tooltip>
              <template #default="{ row }">
                <a v-if="row.canonical_url" :href="row.canonical_url" target="_blank" rel="noopener" class="link">{{ displayTitle(row) }}</a>
                <span v-else>{{ displayTitle(row) }}</span>
              </template>
            </el-table-column>
            <el-table-column label="品牌" min-width="120" show-overflow-tooltip>
              <template #default="{ row }">{{ formatArray(row.result?.brands_mentioned) }}<el-tag v-if="row.is_dongfeng_post" size="small" effect="dark" class="tag-dongfeng">东风</el-tag></template>
            </el-table-column>
            <el-table-column label="摘要" min-width="180" show-overflow-tooltip>
              <template #default="{ row }">{{ row.result?.summary || row.summary || '-' }}</template>
            </el-table-column>
            <el-table-column label="平台" width="70"><template #default="{ row }">{{ platformLabel(row.platform) }}</template></el-table-column>
            <el-table-column label="时间" width="130"><template #default="{ row }">{{ formatTime(row.published_at || row.first_seen_at) }}</template></el-table-column>
          </el-table>
          <el-empty v-if="!loading && !activeRiskPosts.length" :description="riskEmptyDescription" :image-size="50" />
        </div>
      </div>

      <div class="panel">
        <div class="panel__title">热门帖子 Top10 <span class="panel__sub">按点赞量排序</span></div>
        <div class="table-wrap">
          <el-table :data="stats.hotContents || []" size="small" stripe class="board-table">
            <el-table-column label="#" width="40" type="index" />
            <el-table-column label="标题" min-width="200" show-overflow-tooltip>
              <template #default="{ row }">
                <a v-if="row.canonical_url" :href="row.canonical_url" target="_blank" rel="noopener" class="link">{{ displayTitle(row) }}</a>
                <span v-else>{{ displayTitle(row) }}</span>
              </template>
            </el-table-column>
            <el-table-column label="作者" width="110" show-overflow-tooltip><template #default="{ row }">{{ row.author_nickname || '-' }}</template></el-table-column>
            <el-table-column label="点赞" width="70" align="right"><template #default="{ row }">{{ formatNumber(row.metrics?.like_count ?? row.metrics?.digg_count) }}</template></el-table-column>
            <el-table-column label="评论" width="70" align="right"><template #default="{ row }">{{ formatNumber(row.metrics?.comment_count) }}</template></el-table-column>
            <el-table-column label="情感" width="60"><template #default="{ row }"><span class="sentiment-dot" :class="sentimentClass(row.result?.sentiment)"></span>{{ row.result?.sentiment || '-' }}</template></el-table-column>
            <el-table-column label="风险" width="60"><template #default="{ row }"><span class="risk-badge" :class="riskBadgeClass(row.result?.risk_level)">{{ row.result?.risk_level || '-' }}</span></template></el-table-column>
            <el-table-column label="平台" width="70"><template #default="{ row }">{{ platformLabel(row.platform) }}</template></el-table-column>
          </el-table>
          <el-empty v-if="!loading && !stats.hotContents?.length" description="暂无热门帖子" :image-size="50" />
        </div>
      </div>
    </section>

    <!-- 底部 -->
    <footer class="board-footer">
      <router-link to="/dashboard" class="link">数据总览</router-link>
      <span class="board-footer__sep">·</span>
      <router-link to="/tasks" class="link">爬虫任务</router-link>
      <span class="board-footer__sep">·</span>
      <router-link to="/data" class="link">帖子库</router-link>
      <span class="board-footer__sep">·</span>
      <router-link to="/settings" class="link">系统设置</router-link>
      <span class="board-footer__updated">最后更新：{{ lastUpdated || '--' }}</span>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { Refresh } from '@element-plus/icons-vue';
import VChart from 'vue-echarts';
import { use } from 'echarts/core';
import { LineChart, PieChart, BarChart, RadarChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, LegendComponent, TitleComponent, RadarComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { fetchSentimentStats, fetchBrandAnalysis, fetchBrandInsights } from '../api';
import SkyeyeLogo from '../components/SkyeyeLogo.vue';

use([LineChart, PieChart, BarChart, RadarChart, GridComponent, TooltipComponent, LegendComponent, TitleComponent, RadarComponent, CanvasRenderer]);

const stats = ref<any>({});
const brandData = ref<any>(null);
const insights = ref<any[]>([]);
const loading = ref(false);
const days = ref(7);
const riskTab = ref<'high' | 'medium'>('high');
const riskDongfengFilter = ref<'all' | 'dongfeng'>('all');
const currentTime = ref('');
const lastUpdated = ref('');
let timer: ReturnType<typeof setInterval> | null = null;

// ---- 数据加载 ----
async function loadAll() {
  loading.value = true;
  try {
    const [statsRes, brandRes, insightRes] = await Promise.all([
      fetchSentimentStats(days.value),
      fetchBrandAnalysis(),
      fetchBrandInsights().catch(() => ({ data: { insights: [] } })),
    ]);
    stats.value = statsRes.data || {};
    brandData.value = brandRes.data || null;
    insights.value = insightRes.data?.insights || [];
    lastUpdated.value = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
  } finally {
    loading.value = false;
  }
}

async function loadInsights() {
  try {
    const res = await fetchBrandInsights();
    insights.value = res.data?.insights || [];
  } catch { /* ignore */ }
}

function tickClock() { currentTime.value = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }); }

onMounted(() => { loadAll(); tickClock(); timer = setInterval(() => { tickClock(); loadAll(); }, 60_000); });
onUnmounted(() => { if (timer) clearInterval(timer); });

// ---- 辅助函数 ----
function countBy(list: any[] | undefined, key: string, value: string) { return (list || []).find((i) => i[key] === value)?.count ?? 0; }
function sentimentCount(v: string) { return countBy(stats.value.sentimentBreakdown, 'sentiment', v); }
function riskCount(v: string) { return countBy(stats.value.riskBreakdown, 'risk_level', v); }
function escalationCount() { return stats.value.escalationSummary?.escalation_count ?? 0; }
function formatNumber(v: unknown) { const n = Number(v); if (!Number.isFinite(n)) return '-'; return n >= 10000 ? (n / 10000).toFixed(1) + 'w' : String(n); }
function platformLabel(v: string) { return v === 'douyin' ? '抖音' : v === 'xiaohongshu' ? '小红书' : v || '-'; }
function formatArray(v: unknown) { return Array.isArray(v) && v.length ? v.join('、') : '-'; }
function formatTime(v: string | null | undefined) { return v ? new Date(v).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '-'; }
function brandSharePercentage(p: number | string | null | undefined) { const v = Number(p ?? 0); return Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 0; }
function brandProgressColor(item: any) { const neg = Number(item.negative_count ?? 0); const tot = Number(item.post_count ?? item.mention_count ?? 0); if (tot > 0 && neg / tot >= 0.5) return '#f56c6c'; if (Number(item.high_risk_count ?? 0) > 0) return '#e6a23c'; return '#409eff'; }
function sentimentClass(v: string) { return v === '正面' ? 'sentiment-dot--pos' : v === '负面' ? 'sentiment-dot--neg' : 'sentiment-dot--neu'; }
function riskBadgeClass(v: string) { return v === '高' ? 'risk-badge--high' : v === '中' ? 'risk-badge--mid' : 'risk-badge--low'; }
function healthClass(v: string) { return v === '优秀' ? 'health-excellent' : v === '良好' ? 'health-good' : v === '关注' ? 'health-watch' : v === '预警' ? 'health-warning' : v === '危险' ? 'health-danger' : ''; }
function displayTitle(row: any) { if (row.title) return row.title; const b = typeof row.body === 'string' ? row.body.trim() : ''; return b ? b.slice(0, 60) + (b.length > 60 ? '…' : '') : row.platform_content_id || '-'; }

// ---- KPI 卡片 ----
const kpiCards = computed(() => [
  { key: 'total', label: '帖子总量', value: stats.value.contents?.total ?? 0, sub: '', hint: '', cls: '' },
  { key: 'today', label: '今日新增', value: stats.value.contents?.today ?? 0, sub: '', hint: '', cls: 'kpi-card--accent' },
  { key: 'annotated', label: '已标注', value: stats.value.annotated?.total ?? 0, sub: '', hint: '', cls: '' },
  { key: 'high', label: '高风险', value: riskCount('高'), sub: '', hint: '', cls: 'kpi-card--danger' },
  { key: 'negative', label: '负面帖子', value: sentimentCount('负面'), sub: '', hint: '', cls: 'kpi-card--danger' },
  { key: 'escalation', label: '需升级', value: escalationCount(), sub: '', hint: stats.value.escalationSummary?.dongfeng_escalation_count ? `东风系${stats.value.escalationSummary.dongfeng_escalation_count}篇` : '', cls: 'kpi-card--warning' },
]);

// ---- 传播力卡片 ----
const engagementCards = computed(() => {
  const e = stats.value.engagementSummary || {};
  return [
    { key: 'likes', label: '总点赞', value: formatNumber(e.total_likes) },
    { key: 'comments', label: '总评论', value: formatNumber(e.total_comments) },
    { key: 'shares', label: '总转发', value: formatNumber(e.total_shares) },
    { key: 'collects', label: '总收藏', value: formatNumber(e.total_collects) },
    { key: 'plays', label: '总播放', value: formatNumber(e.total_plays) },
    { key: 'avg', label: '篇均点赞', value: formatNumber(e.avg_likes) },
    { key: 'max', label: '最高点赞', value: formatNumber(e.max_likes) },
  ];
});

// ---- 风险列表 ----
function currentRiskSource() { return riskTab.value === 'high' ? (stats.value.highRiskTop || []) : (stats.value.mediumRiskTop || []); }
function riskListCount(tab: 'high' | 'medium') { const l = tab === 'high' ? (stats.value.highRiskTop || []) : (stats.value.mediumRiskTop || []); return riskDongfengFilter.value === 'dongfeng' ? l.filter((r: any) => r.is_dongfeng_post).length : l.length; }
const activeRiskPosts = computed(() => { const l = currentRiskSource(); return riskDongfengFilter.value === 'dongfeng' ? l.filter((r: any) => r.is_dongfeng_post) : l; });
const riskEmptyDescription = computed(() => riskDongfengFilter.value === 'dongfeng' ? (riskTab.value === 'high' ? '高风险列表中暂无东风系帖子' : '中风险列表中暂无东风系帖子') : (riskTab.value === 'high' ? '暂无高风险帖子' : '暂无中风险帖子'));

// ---- 品牌摘要 ----
const brandSummary = computed(() => { const m = stats.value.brandVolumeMeta; if (!m?.brandCount) return ''; const df = (stats.value.brandVolume || []).filter((i: any) => i.is_dongfeng_brand).length; const cp = (stats.value.brandVolume || []).filter((i: any) => i.is_competitor_brand).length; return `${m.brandCount}个品牌 · 东风系${df} · 竞品${cp}`; });

// ---- ECharts 公共 ----
const DT = '#8aa6c8'; const DL = 'rgba(64,158,255,0.15)';

// 情感环形图
const sentimentPieOption = computed(() => ({ tooltip: { trigger: 'item' }, legend: { bottom: 0, textStyle: { color: DT, fontSize: 11 } }, series: [{ type: 'pie', radius: ['45%', '70%'], center: ['50%', '42%'], label: { show: true, color: DT, formatter: '{b}\n{c}', fontSize: 11 }, labelLine: { lineStyle: { color: DL } }, itemStyle: { borderColor: '#0a1929', borderWidth: 2 }, data: [{ name: '正面', value: sentimentCount('正面'), itemStyle: { color: '#67c23a' } }, { name: '中性', value: sentimentCount('中性'), itemStyle: { color: '#5e7a96' } }, { name: '负面', value: sentimentCount('负面'), itemStyle: { color: '#f56c6c' } }] }] }));

// 风险环形图
const riskPieOption = computed(() => ({ tooltip: { trigger: 'item' }, legend: { bottom: 0, textStyle: { color: DT, fontSize: 11 } }, series: [{ type: 'pie', radius: ['45%', '70%'], center: ['50%', '42%'], label: { show: true, color: DT, formatter: '{b}\n{c}', fontSize: 11 }, labelLine: { lineStyle: { color: DL } }, itemStyle: { borderColor: '#0a1929', borderWidth: 2 }, data: [{ name: '高风险', value: riskCount('高'), itemStyle: { color: '#f56c6c' } }, { name: '中风险', value: riskCount('中'), itemStyle: { color: '#e6a23c' } }, { name: '低风险', value: riskCount('低'), itemStyle: { color: '#67c23a' } }] }] }));

// 平台分布
const platformOption = computed(() => { const r = stats.value.platformBreakdown || []; return { tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } }, legend: { bottom: 0, textStyle: { color: DT, fontSize: 11 } }, grid: { left: '8%', right: '5%', top: '8%', bottom: '20%' }, xAxis: { type: 'category', data: r.map((i: any) => platformLabel(i.platform)), axisLine: { lineStyle: { color: DL } }, axisLabel: { color: DT, fontSize: 11 } }, yAxis: { type: 'value', axisLine: { lineStyle: { color: DL } }, axisLabel: { color: DT, fontSize: 11 }, splitLine: { lineStyle: { color: DL } } }, series: [{ name: '正面', type: 'bar', stack: 't', data: r.map((i: any) => i.positive_count ?? 0), itemStyle: { color: '#67c23a' } }, { name: '负面', type: 'bar', stack: 't', data: r.map((i: any) => i.negative_count ?? 0), itemStyle: { color: '#f56c6c' } }, { name: '其他', type: 'bar', stack: 't', data: r.map((i: any) => (i.post_count ?? 0) - (i.positive_count ?? 0) - (i.negative_count ?? 0)), itemStyle: { color: '#5e7a96' } }] }; });

// 声量趋势
const trendOption = computed(() => { const t = stats.value.trend || []; return { tooltip: { trigger: 'axis' }, legend: { bottom: 0, textStyle: { color: DT, fontSize: 11 }, data: ['帖子', '负面', '高风险'] }, grid: { left: '4%', right: '3%', top: '8%', bottom: '18%', containLabel: true }, xAxis: { type: 'category', data: t.map((d: any) => d.date?.slice(5, 10)), axisLine: { lineStyle: { color: DL } }, axisLabel: { color: DT, fontSize: 11 } }, yAxis: { type: 'value', axisLine: { lineStyle: { color: DL } }, axisLabel: { color: DT, fontSize: 11 }, splitLine: { lineStyle: { color: DL } } }, series: [{ name: '帖子', type: 'line', data: t.map((d: any) => d.posts), smooth: true, itemStyle: { color: '#409eff' }, areaStyle: { color: 'rgba(64,158,255,0.1)' } }, { name: '负面', type: 'line', data: t.map((d: any) => d.negative_posts), smooth: true, itemStyle: { color: '#f56c6c' } }, { name: '高风险', type: 'line', data: t.map((d: any) => d.high_risk_posts), smooth: true, itemStyle: { color: '#e6a23c' } }] }; });

// 情感权重雷达图
const weightRadarOption = computed(() => {
  const w = brandData.value?.sentimentWeightStats || stats.value.sentimentWeightStats || [];
  const indicators = [
    { name: '帖子正面', max: 100 },
    { name: '帖子负面', max: 100 },
    { name: '评论正面', max: 100 },
    { name: '评论负面', max: 100 },
  ];
  return {
    tooltip: { trigger: 'item' },
    legend: { bottom: 0, textStyle: { color: DT, fontSize: 11 } },
    radar: { indicator: indicators, center: ['50%', '45%'], radius: '60%', axisName: { color: DT, fontSize: 11 }, splitLine: { lineStyle: { color: DL } }, splitArea: { areaStyle: { color: ['rgba(64,158,255,0.03)', 'rgba(64,158,255,0.06)'] } }, axisLine: { lineStyle: { color: DL } } },
    series: [{
      type: 'radar',
      data: w.map((item: any) => ({
        name: item.sentiment,
        value: [item.avg_post_positive, item.avg_post_negative, item.avg_comment_positive, item.avg_comment_negative],
        itemStyle: { color: item.sentiment === '正面' ? '#67c23a' : item.sentiment === '负面' ? '#f56c6c' : '#5e7a96' },
        areaStyle: { opacity: 0.15 },
      })),
    }],
  };
});

// 东风系 vs 竞品对比
const groupCompareOption = computed(() => {
  const g = brandData.value?.groupComparison || [];
  return {
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    legend: { bottom: 0, textStyle: { color: DT, fontSize: 11 } },
    grid: { left: '8%', right: '5%', top: '8%', bottom: '20%' },
    xAxis: { type: 'category', data: g.map((i: any) => i.brand_group === 'dongfeng' ? '东风系' : i.brand_group === 'competitor' ? '竞品' : '其他'), axisLine: { lineStyle: { color: DL } }, axisLabel: { color: DT, fontSize: 11 } },
    yAxis: { type: 'value', axisLine: { lineStyle: { color: DL } }, axisLabel: { color: DT, fontSize: 11 }, splitLine: { lineStyle: { color: DL } } },
    series: [
      { name: '正面', type: 'bar', stack: 't', data: g.map((i: any) => i.positive_count ?? 0), itemStyle: { color: '#67c23a' } },
      { name: '中性', type: 'bar', stack: 't', data: g.map((i: any) => i.neutral_count ?? 0), itemStyle: { color: '#5e7a96' } },
      { name: '负面', type: 'bar', stack: 't', data: g.map((i: any) => i.negative_count ?? 0), itemStyle: { color: '#f56c6c' } },
      { name: '高风险', type: 'bar', stack: 't2', data: g.map((i: any) => i.high_risk_count ?? 0), itemStyle: { color: '#e6a23c' } },
    ],
  };
});

// 话题分布
const topicOption = computed(() => { const r = (stats.value.topicBreakdown || []).slice(0, 8); return { tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } }, legend: { bottom: 0, textStyle: { color: DT, fontSize: 11 } }, grid: { left: '3%', right: '6%', top: '5%', bottom: '18%', containLabel: true }, xAxis: { type: 'value', axisLine: { lineStyle: { color: DL } }, axisLabel: { color: DT, fontSize: 11 }, splitLine: { lineStyle: { color: DL } } }, yAxis: { type: 'category', data: r.map((i: any) => i.topic).reverse(), axisLine: { lineStyle: { color: DL } }, axisLabel: { color: DT, fontSize: 11 } }, series: [{ name: '正面', type: 'bar', stack: 't', data: r.map((i: any) => i.positive_count ?? 0).reverse(), itemStyle: { color: '#67c23a' } }, { name: '负面', type: 'bar', stack: 't', data: r.map((i: any) => i.negative_count ?? 0).reverse(), itemStyle: { color: '#f56c6c' } }, { name: '其他', type: 'bar', stack: 't', data: r.map((i: any) => (i.mention_count ?? 0) - (i.positive_count ?? 0) - (i.negative_count ?? 0)).reverse(), itemStyle: { color: '#5e7a96' } }] }; });

// 地域分布
const regionOption = computed(() => { const r = (stats.value.regionBreakdown || []).slice(0, 10); return { tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } }, legend: { bottom: 0, textStyle: { color: DT, fontSize: 11 } }, grid: { left: '3%', right: '6%', top: '5%', bottom: '18%', containLabel: true }, xAxis: { type: 'value', axisLine: { lineStyle: { color: DL } }, axisLabel: { color: DT, fontSize: 11 }, splitLine: { lineStyle: { color: DL } } }, yAxis: { type: 'category', data: r.map((i: any) => i.region).reverse(), axisLine: { lineStyle: { color: DL } }, axisLabel: { color: DT, fontSize: 11 } }, series: [{ name: '帖子', type: 'bar', stack: 't', data: r.map((i: any) => i.post_count ?? 0).reverse(), itemStyle: { color: '#409eff' } }, { name: '负面', type: 'bar', stack: 't', data: r.map((i: any) => i.negative_count ?? 0).reverse(), itemStyle: { color: '#f56c6c' } }, { name: '高风险', type: 'bar', stack: 't', data: r.map((i: any) => i.high_risk_count ?? 0).reverse(), itemStyle: { color: '#e6a23c' } }] }; });

// 内容类型分布
const contentTypeOption = computed(() => { const r = stats.value.contentTypeBreakdown || []; return { tooltip: { trigger: 'item' }, legend: { bottom: 0, textStyle: { color: DT, fontSize: 11 } }, series: [{ type: 'pie', radius: ['40%', '65%'], center: ['50%', '42%'], label: { show: true, color: DT, formatter: '{b}\n{c}', fontSize: 11 }, labelLine: { lineStyle: { color: DL } }, itemStyle: { borderColor: '#0a1929', borderWidth: 2 }, data: r.map((i: any) => ({ name: i.content_type === 'video' ? '视频' : i.content_type === 'note' ? '笔记' : i.content_type === 'video_note' ? '视频笔记' : i.content_type === 'live_room' ? '直播间' : i.content_type, value: i.post_count ?? 0, itemStyle: { color: i.content_type === 'video' ? '#409eff' : i.content_type === 'note' ? '#e6a23c' : '#5e7a96' } })) }] }; });

// 品牌风险矩阵（散点图风格柱状）
const brandMatrixOption = computed(() => {
  const r = (brandData.value?.brandRiskMatrix || []).slice(0, 15);
  return {
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (params: any) => {
      const d = params[0];
      const row = r[d.dataIndex];
      return `${row.brand}<br/>高风险: ${row.high_count} · 中风险: ${row.medium_count} · 低风险: ${row.low_count}<br/>正面: ${row.positive_count} · 负面: ${row.negative_count} · 总计: ${row.total}`;
    } },
    legend: { bottom: 0, textStyle: { color: DT, fontSize: 11 } },
    grid: { left: '3%', right: '4%', top: '5%', bottom: '18%', containLabel: true },
    xAxis: { type: 'category', data: r.map((i: any) => i.brand), axisLine: { lineStyle: { color: DL } }, axisLabel: { color: DT, fontSize: 10, rotate: 30 } },
    yAxis: { type: 'value', axisLine: { lineStyle: { color: DL } }, axisLabel: { color: DT, fontSize: 11 }, splitLine: { lineStyle: { color: DL } } },
    series: [
      { name: '高风险', type: 'bar', stack: 't', data: r.map((i: any) => i.high_count ?? 0), itemStyle: { color: '#f56c6c' } },
      { name: '中风险', type: 'bar', stack: 't', data: r.map((i: any) => i.medium_count ?? 0), itemStyle: { color: '#e6a23c' } },
      { name: '低风险', type: 'bar', stack: 't', data: r.map((i: any) => i.low_count ?? 0), itemStyle: { color: '#67c23a' } },
    ],
  };
});
</script>

<style scoped>
.board { min-height: 100vh; background: radial-gradient(ellipse at top, #0a1929 0%, #061327 100%); color: #c0d4e8; padding: 16px 20px 12px; display: flex; flex-direction: column; gap: 14px; }
.board-header { display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 4px 0 8px; border-bottom: 1px solid rgba(64,158,255,0.15); }
.board-title { display: flex; align-items: center; gap: 10px; min-width: 0; }
.board-title__logo-mark { --skyeye-logo-width: 76px; --skyeye-logo-height: 50px; --skyeye-logo-iris-size: 32px; flex: 0 0 auto; }
.board-title__text { display: flex; align-items: baseline; gap: 9px; min-width: 0; }
.board-title__main { font-size: 26px; font-weight: 700; color: #fff; letter-spacing: 4px; text-shadow: 0 0 20px rgba(64,158,255,0.5); }
.board-title__sub { font-size: 16px; color: #5e7a96; letter-spacing: 2px; }
.board-header__right { display: flex; align-items: center; gap: 12px; flex: 0 0 auto; }
.board-header__time { font-size: 13px; color: #5e7a96; font-family: 'SF Mono','Menlo',monospace; min-width: 180px; text-align: right; }

.kpi-row { display: grid; grid-template-columns: repeat(6, minmax(0,1fr)); gap: 14px; }
.kpi-card { background: rgba(16,42,82,0.5); border: 1px solid rgba(64,158,255,0.2); border-radius: 6px; padding: 14px 16px; position: relative; overflow: hidden; }
.kpi-card::before { content: ''; position: absolute; top: 0; left: 0; width: 3px; height: 100%; background: #409eff; }
.kpi-card--accent::before { background: #67c23a; }
.kpi-card--danger::before { background: #f56c6c; }
.kpi-card--warning::before { background: #e6a23c; }
.kpi-card__label { font-size: 13px; color: #5e7a96; margin-bottom: 8px; }
.kpi-card__value { font-size: 30px; font-weight: 700; color: #fff; font-family: 'SF Mono','DIN Alternate','Menlo',monospace; line-height: 1.2; }
.kpi-card__sub { font-size: 14px; color: #5e7a96; margin-left: 4px; }
.kpi-card__hint { font-size: 11px; color: #5e7a96; margin-top: 4px; }

.engagement-row { display: flex; gap: 10px; flex-wrap: wrap; }
.engagement-card { background: rgba(16,42,82,0.35); border: 1px solid rgba(64,158,255,0.1); border-radius: 4px; padding: 8px 14px; display: flex; align-items: center; gap: 8px; }
.engagement-card__label { font-size: 12px; color: #5e7a96; }
.engagement-card__value { font-size: 18px; font-weight: 700; color: #409eff; font-family: 'SF Mono','Menlo',monospace; }

.panel { background: rgba(16,42,82,0.45); border: 1px solid rgba(64,158,255,0.15); border-radius: 6px; padding: 12px 16px; display: flex; flex-direction: column; min-height: 0; min-width: 0; overflow: hidden; }
.panel__title { font-size: 15px; font-weight: 600; color: #c0d4e8; margin-bottom: 8px; display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
.panel__title-left { display: flex; align-items: center; gap: 8px; }
.panel__sub { font-size: 12px; font-weight: 400; color: #5e7a96; }
.panel__filters { display: flex; gap: 8px; flex-wrap: wrap; }
.panel__chart { height: 240px; width: 100%; }
.panel__chart--wide { height: 280px; }
.panel--scroll { overflow: hidden; }

.chart-row { display: grid; gap: 14px; min-width: 0; }
.chart-row--3 { grid-template-columns: repeat(3, minmax(0,1fr)); }
.chart-row--2 { grid-template-columns: repeat(2, minmax(0,1fr)); }
.chart-row--1 { grid-template-columns: minmax(0,1fr); }

.brand-list { overflow-y: auto; flex: 1; max-height: 300px; padding-right: 4px; }
.brand-item { padding: 8px 0; border-bottom: 1px solid rgba(64,158,255,0.08); }
.brand-item:last-child { border-bottom: none; }
.brand-item__head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; }
.brand-item__name { font-size: 13px; font-weight: 600; color: #c0d4e8; display: flex; align-items: center; gap: 4px; }
.brand-item__count { font-size: 12px; color: #5e7a96; }
.brand-item__stats { display: flex; gap: 10px; margin-top: 4px; font-size: 11px; }
.s-pos { color: #67c23a; } .s-neu { color: #5e7a96; } .s-neg { color: #f56c6c; } .s-danger { color: #f56c6c; font-weight: 600; } .s-warning { color: #e6a23c; }

.tag-dongfeng { background: rgba(230,162,60,0.2)!important; border-color: rgba(230,162,60,0.4)!important; color: #e6a23c!important; }
.tag-competitor { background: rgba(64,158,255,0.15)!important; border-color: rgba(64,158,255,0.4)!important; color: #409eff!important; }

.table-wrap { flex: 1; overflow: auto; max-height: 320px; min-width: 0; }
.board-table { background: transparent!important; width: 100%; }
.board-table :deep(.el-table__inner-wrapper) { background: transparent; }
.board-table :deep(th.el-table__cell) { background: rgba(64,158,255,0.08)!important; color: #8aa6c8!important; border-bottom: 1px solid rgba(64,158,255,0.15)!important; }
.board-table :deep(td.el-table__cell) { color: #c0d4e8!important; border-bottom: 1px solid rgba(64,158,255,0.08)!important; }
.board-table :deep(.el-table__body tr:hover > td.el-table__cell) { background: rgba(64,158,255,0.06)!important; }
.board-table :deep(.el-table__body tr.el-table__row--striped td.el-table__cell) { background: rgba(64,158,255,0.03)!important; }

.link { color: #409eff; text-decoration: none; }
.link:hover { text-decoration: underline; }
.risk-badge { display: inline-block; padding: 1px 6px; border-radius: 3px; font-size: 11px; font-weight: 600; }
.risk-badge--high { background: rgba(245,108,108,0.2); color: #f56c6c; }
.risk-badge--mid { background: rgba(230,162,60,0.2); color: #e6a23c; }
.risk-badge--low { background: rgba(103,194,58,0.2); color: #67c23a; }
.sentiment-dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; margin-right: 2px; vertical-align: middle; }
.sentiment-dot--pos { background: #67c23a; } .sentiment-dot--neg { background: #f56c6c; } .sentiment-dot--neu { background: #5e7a96; }

.insight-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; overflow-y: auto; max-height: 500px; }
.insight-card { background: rgba(16,42,82,0.5); border: 1px solid rgba(64,158,255,0.15); border-left: 3px solid #409eff; border-radius: 6px; padding: 12px 14px; }
.insight-card.health-excellent { border-left-color: #67c23a; }
.insight-card.health-good { border-left-color: #409eff; }
.insight-card.health-watch { border-left-color: #e6a23c; }
.insight-card.health-warning { border-left-color: #f56c6c; }
.insight-card.health-danger { border-left-color: #f56c6c; }
.insight-card__head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.insight-card__brand { font-size: 15px; font-weight: 700; color: #fff; }
.insight-card__score { font-size: 24px; font-weight: 700; color: #409eff; font-family: 'SF Mono','Menlo',monospace; margin-left: auto; }
.insight-card__label { font-size: 11px; padding: 1px 6px; border-radius: 3px; font-weight: 600; }
.insight-card__label.health-excellent { background: rgba(103,194,58,0.2); color: #67c23a; }
.insight-card__label.health-good { background: rgba(64,158,255,0.2); color: #409eff; }
.insight-card__label.health-watch { background: rgba(230,162,60,0.2); color: #e6a23c; }
.insight-card__label.health-warning { background: rgba(245,108,108,0.2); color: #f56c6c; }
.insight-card__label.health-danger { background: rgba(245,108,108,0.3); color: #f56c6c; }
.insight-card__summary { font-size: 12px; color: #c0d4e8; margin-bottom: 8px; line-height: 1.5; }
.insight-card__section { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 6px; align-items: center; }
.insight-card__section-title { font-size: 11px; font-weight: 600; margin-right: 4px; }
.insight-tag { font-size: 11px; padding: 1px 6px; border-radius: 3px; background: rgba(64,158,255,0.1); }
.insight-tag.s-pos { background: rgba(103,194,58,0.15); color: #67c23a; }
.insight-tag.s-neg { background: rgba(245,108,108,0.15); color: #f56c6c; }
.insight-card__recommend { font-size: 11px; color: #5e7a96; margin-top: 6px; padding-top: 6px; border-top: 1px solid rgba(64,158,255,0.08); }

.board-footer { display: flex; align-items: center; gap: 8px; padding: 6px 0; font-size: 12px; color: #5e7a96; border-top: 1px solid rgba(64,158,255,0.1); }
.board-footer__sep { color: rgba(94,122,150,0.4); }
.board-footer__updated { margin-left: auto; font-family: 'SF Mono','Menlo',monospace; }

@media (max-width: 1400px) { .kpi-row { grid-template-columns: repeat(3, 1fr); } .chart-row--3 { grid-template-columns: repeat(2, 1fr); } }
@media (max-width: 900px) {
  .board-header { align-items: flex-start; flex-direction: column; }
  .board-title__logo-mark { --skyeye-logo-width: 64px; --skyeye-logo-height: 42px; --skyeye-logo-line-width: 2.9; --skyeye-logo-iris-size: 26px; --skyeye-logo-glint-left: 6px; --skyeye-logo-glint-top: 5px; --skyeye-logo-glint-size: 3.5px; }
  .board-title__text { flex-wrap: wrap; row-gap: 2px; }
  .board-header__right { width: 100%; flex-wrap: wrap; }
  .board-header__time { min-width: 0; text-align: left; }
  .kpi-row { grid-template-columns: repeat(2, 1fr); }
  .chart-row--3, .chart-row--2 { grid-template-columns: 1fr; }
  .board-title__main { font-size: 20px; }
}
</style>
