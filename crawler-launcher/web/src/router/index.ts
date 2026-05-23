import { createRouter, createWebHistory } from 'vue-router';

const routes = [
  { path: '/', name: 'dashboard', component: () => import('../views/Dashboard.vue'), meta: { title: '总览' } },
  { path: '/tasks', name: 'tasks', component: () => import('../views/Tasks.vue'), meta: { title: '爬虫任务' } },
  { path: '/leads', name: 'leads', component: () => import('../views/Leads.vue'), meta: { title: '线索' } },
  { path: '/data', name: 'data', component: () => import('../views/DataBrowser.vue'), meta: { title: '数据浏览' } },
  { path: '/competitors', name: 'competitors', component: () => import('../views/Competitors.vue'), meta: { title: '竞品配置' } },
  { path: '/keywords', name: 'keywords', component: () => import('../views/Keywords.vue'), meta: { title: '关键词' } },
  { path: '/schedules', name: 'schedules', component: () => import('../views/Schedules.vue'), meta: { title: '定时任务' } },
  { path: '/settings', name: 'settings', component: () => import('../views/Settings.vue'), meta: { title: '系统设置' } },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
});

router.beforeEach((to) => {
  document.title = `${to.meta.title || '线索猎手'} · 仪表板`;
});

export default router;
