import { createRouter, createWebHistory } from 'vue-router';
import { fetchAuthMe } from '../api';

const routes = [
  { path: '/login', name: 'login', component: () => import('../views/Login.vue'), meta: { title: '管理员登录', public: true } },
  { path: '/', name: 'board', component: () => import('../views/SentimentBoard.vue'), meta: { title: '舆情看板', fullscreen: true } },
  { path: '/dashboard', name: 'dashboard', component: () => import('../views/Dashboard.vue'), meta: { title: '数据总览' } },
  { path: '/tasks', name: 'tasks', component: () => import('../views/Tasks.vue'), meta: { title: '爬虫任务' } },
  { path: '/data', name: 'data', component: () => import('../views/DataBrowser.vue'), meta: { title: '帖子库' } },
  { path: '/competitors', name: 'competitors', component: () => import('../views/Competitors.vue'), meta: { title: '竞品配置' } },
  { path: '/keywords', name: 'keywords', component: () => import('../views/Keywords.vue'), meta: { title: '关键词' } },
  { path: '/schedules', name: 'schedules', component: () => import('../views/Schedules.vue'), meta: { title: '定时任务' } },
  { path: '/settings', name: 'settings', component: () => import('../views/Settings.vue'), meta: { title: '系统设置' } },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
});

router.beforeEach(async (to) => {
  document.title = `${to.meta.title || '东风舆情雷达'} · 舆情监控`;
  if (to.meta.public) return true;
  try {
    const res = await fetchAuthMe();
    if (res.data.authenticated && res.data.user?.role === 'admin') return true;
    if (res.data.authenticated && res.data.user?.role !== 'admin') {
      return { name: 'login', query: { next: to.fullPath, context: 'console' }, replace: true };
    }
  } catch {
    if (import.meta.env.DEV) return true;
  }
  return { name: 'login', query: { next: to.fullPath, context: 'console' } };
});

export default router;
