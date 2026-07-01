<template>
  <router-view v-if="route.path === '/login' || route.meta.fullscreen" />
  <el-container v-else style="height: 100vh">
    <el-aside width="200px" style="border-right: 1px solid #e6e6e6">
      <div style="padding: 16px; font-size: 16px; font-weight: 600; border-bottom: 1px solid #e6e6e6; display: flex; justify-content: space-between; align-items: center">
        <span>东风天眼</span>
        <el-button link type="primary" size="small" @click="doLogout">退出</el-button>
      </div>
      <el-menu :default-active="route.path" router style="border-right: none">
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
    <el-main style="padding: 20px; background: #f5f7fa; overflow-y: auto">
      <router-view />
    </el-main>
  </el-container>
</template>

<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router';
import { DataAnalysis, VideoPlay, Document, Monitor, Search, Timer, Setting, Odometer } from '@element-plus/icons-vue';
import { logout } from './api';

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
