<template>
  <div>
    <h2 style="margin-top: 0">系统设置</h2>
    <el-card shadow="hover" style="margin-bottom: 16px">
      <template #header>TikHub 配置</template>
      <el-form label-width="120px">
        <el-form-item label="API Token">
          <el-input v-model="settings.token" type="password" show-password placeholder="输入新 Token 以更新（留空则不修改）" />
          <span style="font-size: 12px; color: #999; margin-top: 4px">当前：{{ tokenPrefix }}</span>
        </el-form-item>
        <el-form-item label="速率限制">
          <el-input-number v-model="settings.rpm" :min="1" :max="100" /> <span style="margin-left: 8px">RPM</span>
        </el-form-item>
        <el-form-item>
          <el-button type="primary" @click="saveSettings">保存</el-button>
        </el-form-item>
      </el-form>
    </el-card>

    <el-card shadow="hover">
      <template #header>系统状态</template>
      <el-descriptions :column="2" border>
        <el-descriptions-item label="数据库">PostgreSQL 16</el-descriptions-item>
        <el-descriptions-item label="API 服务器">Fastify</el-descriptions-item>
        <el-descriptions-item label="今日 API 调用">{{ apiUsageToday }}</el-descriptions-item>
        <el-descriptions-item label="运行中任务">{{ runningTasks }}</el-descriptions-item>
      </el-descriptions>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { ElMessage } from 'element-plus';
import { fetchOverview, fetchTikhubToken, updateTikhubToken, fetchRpm, updateRpm } from '../api';

const settings = ref({ token: '', rpm: 30 });
const tokenPrefix = ref('');
const apiUsageToday = ref(0);
const runningTasks = ref(0);

async function saveSettings() {
  try {
    if (settings.value.token) {
      await updateTikhubToken(settings.value.token);
    }
    const res = await updateRpm(settings.value.rpm);
    settings.value.rpm = res.data.rpm;
    settings.value.token = '';
    await loadTokenInfo();
    ElMessage.success('设置已保存');
  } catch (e: any) {
    ElMessage.error(e?.response?.data?.message || '保存失败');
  }
}

async function loadTokenInfo() {
  try {
    const [tokenRes, rpmRes] = await Promise.all([fetchTikhubToken(), fetchRpm()]);
    tokenPrefix.value = tokenRes.data.has_token ? tokenRes.data.prefix : '未配置';
    settings.value.rpm = rpmRes.data.rpm;
  } catch {}
}

onMounted(async () => {
  await loadTokenInfo();
  try {
    const res = await fetchOverview();
    apiUsageToday.value = res.data.apiUsage?.today ?? 0;
    runningTasks.value = res.data.tasks?.running ?? 0;
  } catch {}
});
</script>
