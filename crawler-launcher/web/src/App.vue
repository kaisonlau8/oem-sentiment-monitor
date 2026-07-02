<template>
  <router-view v-if="route.path === '/login' || route.meta.fullscreen" />
  <el-container v-else class="app-shell">
    <el-aside width="220px" class="app-shell__aside">
      <div class="app-brand">
        <div class="app-brand__identity">
          <SkyeyeLogo class="app-brand__logo" />
          <span class="app-brand__name">东风天眼</span>
        </div>
        <el-button link type="primary" size="small" @click="doLogout">退出</el-button>
      </div>
      <el-menu :default-active="route.path" router class="app-menu">
        <el-menu-item index="/">
          <el-icon><DataAnalysis /></el-icon>
          <span>舆情看板</span>
        </el-menu-item>
        <el-menu-item index="/dashboard">
          <el-icon><Odometer /></el-icon>
          <span>数据总览</span>
        </el-menu-item>
        <el-menu-item index="/tasks">
          <el-icon><VideoPlay /></el-icon>
          <span>爬虫任务</span>
        </el-menu-item>
        <el-menu-item index="/data">
          <el-icon><Document /></el-icon>
          <span>帖子库</span>
        </el-menu-item>
        <el-menu-item index="/competitors">
          <el-icon><Monitor /></el-icon>
          <span>竞品配置</span>
        </el-menu-item>
        <el-menu-item index="/keywords">
          <el-icon><Search /></el-icon>
          <span>关键词</span>
        </el-menu-item>
        <el-menu-item index="/schedules">
          <el-icon><Timer /></el-icon>
          <span>定时任务</span>
        </el-menu-item>
        <el-menu-item index="/settings">
          <el-icon><Setting /></el-icon>
          <span>系统设置</span>
        </el-menu-item>
      </el-menu>
    </el-aside>
    <el-main class="app-shell__main">
      <router-view />
    </el-main>
  </el-container>
</template>

<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router';
import { DataAnalysis, VideoPlay, Document, Monitor, Search, Timer, Setting, Odometer } from '@element-plus/icons-vue';
import { logout } from './api';
import SkyeyeLogo from './components/SkyeyeLogo.vue';

const route = useRoute();
const router = useRouter();

async function doLogout() {
  try {
    await logout();
  } finally {
    router.push('/login');
  }
}
</script>

<style scoped>
.app-shell {
  height: 100vh;
}
.app-shell__aside {
  background: linear-gradient(180deg, #08182d 0%, #061327 100%);
  border-right: 1px solid rgba(64, 158, 255, 0.18);
}
.app-shell__main {
  padding: 20px;
  background: #f5f7fa;
  overflow-y: auto;
}
.app-brand {
  min-height: 68px;
  padding: 12px 14px;
  border-bottom: 1px solid rgba(64, 158, 255, 0.16);
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.app-brand__identity {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.app-brand__logo {
  --skyeye-logo-width: 48px;
  --skyeye-logo-height: 32px;
  --skyeye-logo-iris-size: 20px;
  --skyeye-logo-line-width: 2.8;
  --skyeye-logo-glint-left: 4px;
  --skyeye-logo-glint-top: 4px;
  --skyeye-logo-glint-size: 3px;
  flex: 0 0 auto;
}
.app-brand__name {
  color: #fff;
  font-size: 16px;
  font-weight: 700;
  letter-spacing: 2px;
  text-shadow: 0 0 14px rgba(64, 158, 255, 0.45);
}
.app-menu {
  border-right: none;
  background: transparent;
}
.app-menu :deep(.el-menu-item) {
  color: #8aa6c8;
}
.app-menu :deep(.el-menu-item:hover) {
  background: rgba(64, 158, 255, 0.1);
  color: #d9f3ff;
}
.app-menu :deep(.el-menu-item.is-active) {
  background: rgba(64, 158, 255, 0.16);
  color: #69c8ff;
}
</style>
