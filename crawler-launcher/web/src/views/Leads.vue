<template>
  <div>
    <h2 style="margin-top: 0">线索</h2>
    <el-form :inline="true" style="margin-bottom: 16px">
      <el-form-item label="平台">
        <el-select v-model="filters.platform" placeholder="全部" clearable style="width: 140px" @change="loadLeads">
          <el-option label="抖音" value="douyin" />
          <el-option label="小红书" value="xiaohongshu" />
        </el-select>
      </el-form-item>
      <el-form-item label="意向等级">
        <el-select v-model="filters.intent_level" placeholder="全部" clearable style="width: 140px" @change="loadLeads">
          <el-option label="强" value="强" />
          <el-option label="中" value="中" />
          <el-option label="弱" value="弱" />
        </el-select>
      </el-form-item>
    </el-form>

    <el-table :data="leads" stripe v-loading="loading">
      <el-table-column prop="intent_level" label="意向" width="60">
        <template #default="{ row }">
          <el-tag :type="row.intent_level === '强' ? 'danger' : row.intent_level === '中' ? 'warning' : 'info'" size="small">{{ row.intent_level }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="评论内容" min-width="250">
        <template #default="{ row }">{{ (row.raw?.comment_text || '').substring(0, 100) }}</template>
      </el-table-column>
      <el-table-column prop="commenter_nickname" label="评论者" width="120">
        <template #default="{ row }">{{ row.raw?.commenter_nickname || '-' }}</template>
      </el-table-column>
      <el-table-column prop="city" label="城市" width="80" />
      <el-table-column prop="own_brand" label="自有品牌" width="90" />
      <el-table-column prop="competitor_brand" label="竞品品牌" width="90" />
      <el-table-column prop="platform" label="平台" width="80">
        <template #default="{ row }">{{ row.platform === 'douyin' ? '抖音' : '小红书' }}</template>
      </el-table-column>
      <el-table-column prop="created_at" label="抓取时间" width="160">
        <template #default="{ row }">{{ new Date(row.created_at).toLocaleString('zh-CN') }}</template>
      </el-table-column>
    </el-table>

    <el-pagination
      v-if="total > 20"
      style="margin-top: 16px; justify-content: center"
      :total="total"
      :page-size="20"
      @current-change="(p: number) => { filters.offset = String((p - 1) * 20); loadLeads() }"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { fetchLeads } from '../api';

const leads = ref<any[]>([]);
const loading = ref(false);
const total = ref(0);
const filters = ref<Record<string, string>>({});

async function loadLeads() {
  loading.value = true;
  try {
    const res = await fetchLeads(filters.value);
    leads.value = res.data.rows || [];
    total.value = res.data.total || 0;
  } finally {
    loading.value = false;
  }
}

onMounted(loadLeads);
</script>
