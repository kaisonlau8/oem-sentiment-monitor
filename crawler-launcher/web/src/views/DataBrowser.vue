<template>
  <div>
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px">
      <h2 style="margin: 0">数据浏览</h2>
      <span style="color: #909399; font-size: 14px">共 {{ total }} 条</span>
    </div>

    <el-form :inline="true" style="margin-bottom: 16px">
      <el-form-item label="平台">
        <el-select v-model="filters.platform" placeholder="全部" clearable style="width: 120px" @change="resetAndLoad">
          <el-option label="抖音" value="douyin" />
          <el-option label="小红书" value="xiaohongshu" />
        </el-select>
      </el-form-item>
      <el-form-item v-if="activeTab === 'contents'" label="类型">
        <el-select v-model="filters.content_type" placeholder="全部" clearable style="width: 120px" @change="resetAndLoad">
          <el-option label="视频" value="video" />
          <el-option label="笔记" value="note" />
          <el-option label="直播" value="live" />
        </el-select>
      </el-form-item>
      <el-form-item label="搜索">
        <el-input
          v-model="filters.keyword"
          :placeholder="searchPlaceholder"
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

    <el-tabs v-model="activeTab" @tab-change="onTabChange">
      <el-tab-pane label="账号" name="accounts">
        <el-table :data="items" stripe v-loading="loading" size="small">
          <el-table-column prop="nickname" label="昵称" min-width="140" />
          <el-table-column prop="handle" label="抖音号" width="120">
            <template #default="{ row }">{{ row.handle || '-' }}</template>
          </el-table-column>
          <el-table-column prop="platform_account_id" label="平台 ID" min-width="160" show-overflow-tooltip />
          <el-table-column prop="platform" label="平台" width="80">
            <template #default="{ row }">{{ row.platform === 'douyin' ? '抖音' : row.platform === 'xiaohongshu' ? '小红书' : row.platform || '-' }}</template>
          </el-table-column>
          <el-table-column prop="follower_count" label="粉丝" width="80" />
          <el-table-column prop="verification_text" label="认证" min-width="120" show-overflow-tooltip />
          <el-table-column label="IP属地" width="100">
            <template #default="{ row }">{{ formatIpLocation(row.ip_location) }}</template>
          </el-table-column>
          <el-table-column prop="last_seen_at" label="最近出现" width="160">
            <template #default="{ row }">{{ formatTime(row.last_seen_at) }}</template>
          </el-table-column>
        </el-table>
      </el-tab-pane>
      <el-tab-pane label="内容" name="contents">
        <el-table :data="items" stripe v-loading="loading" size="small">
          <el-table-column prop="title" label="标题" min-width="200" show-overflow-tooltip />
          <el-table-column prop="content_type" label="类型" width="80" />
          <el-table-column prop="platform" label="平台" width="80">
            <template #default="{ row }">{{ row.platform === 'douyin' ? '抖音' : row.platform === 'xiaohongshu' ? '小红书' : row.platform || '-' }}</template>
          </el-table-column>
          <el-table-column prop="source_keyword" label="搜索词" width="140" show-overflow-tooltip />
          <el-table-column prop="published_at" label="发布时间" width="160">
            <template #default="{ row }">{{ formatTime(row.published_at) }}</template>
          </el-table-column>
          <el-table-column prop="last_seen_at" label="最近出现" width="160">
            <template #default="{ row }">{{ formatTime(row.last_seen_at) }}</template>
          </el-table-column>
        </el-table>
      </el-tab-pane>
      <el-tab-pane label="评论" name="comments">
        <el-table :data="items" stripe v-loading="loading" size="small">
          <el-table-column prop="body" label="内容" min-width="200" show-overflow-tooltip />
          <el-table-column prop="content_title" label="帖子标题" min-width="160" show-overflow-tooltip>
            <template #default="{ row }">{{ row.content_title || '-' }}</template>
          </el-table-column>
          <el-table-column label="竞品组ID" min-width="140">
            <template #default="{ row }">
              <template v-if="row.competitor_groups?.length">
                <el-tooltip
                  v-for="g in row.competitor_groups"
                  :key="'c-' + g.id"
                  :content="groupTip(g)"
                  placement="top"
                >
                  <el-tag size="small" type="warning" style="margin: 2px 4px 2px 0; cursor: help">{{ g.id }}</el-tag>
                </el-tooltip>
              </template>
              <span v-else>-</span>
            </template>
          </el-table-column>
          <el-table-column label="关键词组ID" min-width="140">
            <template #default="{ row }">
              <template v-if="row.keyword_groups?.length">
                <el-tooltip
                  v-for="g in row.keyword_groups"
                  :key="'k-' + g.id"
                  :content="groupTip(g)"
                  placement="top"
                >
                  <el-tag size="small" type="info" style="margin: 2px 4px 2px 0; cursor: help">{{ g.id }}</el-tag>
                </el-tooltip>
              </template>
              <span v-else>-</span>
            </template>
          </el-table-column>
          <el-table-column label="线索意向" width="90">
            <template #default="{ row }">
              <el-tag v-if="row.lead_intent_level" :type="intentTagType(row.lead_intent_level)" size="small">
                {{ row.lead_intent_level }}
              </el-tag>
              <span v-else>-</span>
            </template>
          </el-table-column>
          <el-table-column prop="author_nickname" label="评论者" width="110" show-overflow-tooltip>
            <template #default="{ row }">{{ row.author_nickname || '-' }}</template>
          </el-table-column>
          <el-table-column label="平台号" width="110" show-overflow-tooltip>
            <template #default="{ row }">{{ row.author_handle || '-' }}</template>
          </el-table-column>
          <el-table-column label="主页" min-width="150" show-overflow-tooltip>
            <template #default="{ row }">
              <a
                v-if="row.author_profile_url"
                :href="row.author_profile_url"
                target="_blank"
                rel="noopener noreferrer"
              >{{ row.author_profile_user_id || '打开主页' }}</a>
              <span v-else>{{ row.author_profile_user_id || row.author_platform_account_id || '-' }}</span>
            </template>
          </el-table-column>
          <el-table-column label="短链" min-width="180">
            <template #default="{ row }">
              <template v-if="shortLinkMap[row.id]">
                <el-link type="primary" :href="shortLinkMap[row.id]" target="_blank" style="margin-right: 8px">
                  打开
                </el-link>
                <el-button link type="primary" size="small" @click="copyShortLink(row.id)">复制</el-button>
              </template>
              <span v-else-if="row.author_profile_url" style="color: #909399; font-size: 12px">待生成</span>
              <span v-else>-</span>
            </template>
          </el-table-column>
          <el-table-column prop="platform" label="平台" width="80">
            <template #default="{ row }">{{ row.platform === 'douyin' ? '抖音' : row.platform === 'xiaohongshu' ? '小红书' : row.platform || '-' }}</template>
          </el-table-column>
          <el-table-column prop="like_count" label="赞" width="60" />
          <el-table-column prop="published_at" label="时间" width="160">
            <template #default="{ row }">{{ formatTime(row.published_at) }}</template>
          </el-table-column>
        </el-table>
      </el-tab-pane>
    </el-tabs>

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
import { ref, computed, onMounted } from 'vue';
import { ElMessage } from 'element-plus';
import { fetchAccounts, fetchContents, fetchComments, batchLookupShortLinks } from '../api';
import { formatIpLocation } from '../utils/display';
import { intentTagType } from '../utils/intent';

const activeTab = ref<'accounts' | 'contents' | 'comments'>('accounts');
const items = ref<any[]>([]);
const loading = ref(false);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);
const filters = ref({
  platform: '',
  keyword: '',
  content_type: '',
});
const shortLinkMap = ref<Record<string, string>>({});

const searchPlaceholder = computed(() => {
  if (activeTab.value === 'accounts') return '昵称 / 抖音号 / sec_uid';
  if (activeTab.value === 'contents') return '标题 / 正文 / 搜索词';
  return '评论内容 / 评论者昵称 / 帖子标题';
});

function formatTime(value: string | null | undefined) {
  if (!value) return '-';
  return new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
}

function groupTip(g: { id?: string; name?: string; created_by?: string }) {
  const parts = [`ID: ${g.id || '-'}`];
  if (g.name) parts.push(`组名: ${g.name}`);
  if (g.created_by) parts.push(`创建人: ${g.created_by}`);
  return parts.join(' · ');
}

function buildParams() {
  const params: Record<string, string> = {
    limit: String(pageSize.value),
    offset: String((page.value - 1) * pageSize.value),
  };
  if (filters.value.platform) params.platform = filters.value.platform;
  if (filters.value.keyword.trim()) params.keyword = filters.value.keyword.trim();
  if (activeTab.value === 'contents' && filters.value.content_type) {
    params.content_type = filters.value.content_type;
  }
  return params;
}

async function loadShortLinksForComments(rows: any[]) {
  const ids = rows.map((r) => r.id).filter(Boolean);
  if (!ids.length) {
    shortLinkMap.value = {};
    return;
  }
  try {
    const res = await batchLookupShortLinks(ids);
    const map: Record<string, string> = {};
    for (const item of res.data || []) {
      if (item.comment_id && item.url) map[item.comment_id] = item.url;
    }
    shortLinkMap.value = map;
  } catch {
    shortLinkMap.value = {};
  }
}

async function copyShortLink(commentId: string) {
  const url = shortLinkMap.value[commentId];
  if (!url) return;
  try {
    await navigator.clipboard.writeText(url);
    ElMessage.success('短链已复制');
  } catch {
    ElMessage.error('复制失败');
  }
}

async function loadData() {
  loading.value = true;
  try {
    const fn = { accounts: fetchAccounts, contents: fetchContents, comments: fetchComments }[activeTab.value];
    const res = await fn!(buildParams());
    items.value = res.data.rows || [];
    total.value = res.data.total || 0;
    if (activeTab.value === 'comments') {
      await loadShortLinksForComments(items.value);
    } else {
      shortLinkMap.value = {};
    }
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

function onTabChange() {
  page.value = 1;
  filters.value = { platform: '', keyword: '', content_type: '' };
  loadData();
}

onMounted(loadData);
</script>
