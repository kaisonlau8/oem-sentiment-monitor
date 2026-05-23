<template>
  <div>
    <h2 style="margin-top: 0">数据浏览</h2>
    <el-tabs v-model="activeTab" @tab-change="loadData">
      <el-tab-pane label="账号" name="accounts">
        <el-table :data="items" stripe v-loading="loading" size="small">
          <el-table-column prop="nickname" label="昵称" min-width="120" />
          <el-table-column prop="handle" label="ID" width="140" />
          <el-table-column prop="platform" label="平台" width="80">
            <template #default="{ row }">{{ row.platform === 'douyin' ? '抖音' : '小红书' }}</template>
          </el-table-column>
          <el-table-column prop="follower_count" label="粉丝" width="80" />
          <el-table-column prop="verification_text" label="认证" min-width="120" />
          <el-table-column prop="ip_location" label="IP属地" width="100" />
        </el-table>
      </el-tab-pane>
      <el-tab-pane label="内容" name="contents">
        <el-table :data="items" stripe v-loading="loading" size="small">
          <el-table-column prop="title" label="标题" min-width="200" />
          <el-table-column prop="content_type" label="类型" width="80" />
          <el-table-column prop="platform" label="平台" width="80">
            <template #default="{ row }">{{ row.platform === 'douyin' ? '抖音' : '小红书' }}</template>
          </el-table-column>
          <el-table-column prop="source_keyword" label="搜索词" width="140" />
          <el-table-column prop="published_at" label="发布时间" width="160" />
        </el-table>
      </el-tab-pane>
      <el-tab-pane label="评论" name="comments">
        <el-table :data="items" stripe v-loading="loading" size="small">
          <el-table-column prop="body" label="内容" min-width="250" />
          <el-table-column prop="platform" label="平台" width="80">
            <template #default="{ row }">{{ row.platform === 'douyin' ? '抖音' : '小红书' }}</template>
          </el-table-column>
          <el-table-column prop="like_count" label="赞" width="60" />
          <el-table-column prop="published_at" label="时间" width="160" />
        </el-table>
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { fetchAccounts, fetchContents, fetchComments } from '../api';

const activeTab = ref('accounts');
const items = ref<any[]>([]);
const loading = ref(false);

async function loadData() {
  loading.value = true;
  try {
    const fn = { accounts: fetchAccounts, contents: fetchContents, comments: fetchComments }[activeTab.value];
    const res = await fn!({ limit: '50' });
    items.value = res.data.rows || [];
  } finally {
    loading.value = false;
  }
}

onMounted(loadData);
</script>
