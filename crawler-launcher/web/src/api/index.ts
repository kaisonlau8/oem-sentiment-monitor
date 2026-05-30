import axios from 'axios';

const api = axios.create({
  baseURL: '/api',
  timeout: 30_000,
});

// ============================================================
// ⚠️ 临时鉴权（INTERIM）—— 配合后端 server/auth.mjs 的临时全局 token。
// 仪表板首次打开会弹框要求输入一次性令牌，存浏览器 localStorage 并自动附到每个请求头。
// 【后期移除完整鉴权时】整块删除即可：
//   1) 删除下面 TOKEN_KEY / get|set|clearAuthToken / promptAuthToken / 两个 interceptor；
//   2) 后端 .env 设 API_AUTH_ENABLED=false（或清空 API_AUTH_TOKEN）。
// ============================================================
const TOKEN_KEY = 'API_AUTH_TOKEN';
let prompting = false;

export const getAuthToken = () => localStorage.getItem(TOKEN_KEY) || '';
export const setAuthToken = (t: string) => localStorage.setItem(TOKEN_KEY, t.trim());
export const clearAuthToken = () => localStorage.removeItem(TOKEN_KEY);

function promptAuthToken(message = '请输入 API 访问令牌（临时鉴权，向负责人索取）：'): string {
  if (prompting) return getAuthToken();
  prompting = true;
  try {
    const input = window.prompt(message, getAuthToken());
    if (input !== null) setAuthToken(input);
  } finally {
    prompting = false;
  }
  return getAuthToken();
}

api.interceptors.request.use((config) => {
  let token = getAuthToken();
  if (!token) token = promptAuthToken();        // 首次无令牌时弹一次
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (error) => {
    if (error.response?.status === 401) {        // 令牌错/失效：清除并重新录入
      clearAuthToken();
      promptAuthToken('API 令牌无效或已失效，请重新输入：');
    }
    return Promise.reject(error);
  },
);
// ============================ INTERIM 结束 ============================

export default api;

// ---- 任务 ----
export const fetchTasks = (params?: Record<string, string>) => api.get('/tasks', { params });
export const createTask = (data: { task_type: string; params: Record<string, any> }) => api.post('/tasks', data);
export const fetchTask = (id: number) => api.get(`/tasks/${id}`);
export const updateTask = (id: number, action: string) => api.patch(`/tasks/${id}`, { action });
export const deleteTask = (id: number) => api.delete(`/tasks/${id}`);
export const fetchTaskLogs = (id: number, params?: Record<string, string>) => api.get(`/tasks/${id}/logs`, { params });
export const fetchTaskStats = (id: number) => api.get(`/tasks/${id}/stats`);
export const fetchCrawlStatus = () => api.get('/crawl/status');
export const crawlRun = (data: { task_type: string; params: Record<string, any> }) => api.post('/crawl/run', data);
export const crawlCancel = (taskId: number) => api.post('/crawl/cancel', { task_id: taskId });

// ---- 数据 ----
export const fetchAccounts = (params?: Record<string, string>) => api.get('/accounts', { params });
export const fetchContents = (params?: Record<string, string>) => api.get('/contents', { params });
export const fetchComments = (params?: Record<string, string>) => api.get('/comments', { params });
export const fetchLeads = (params?: Record<string, string>) => api.get('/leads', { params });
export const backfillLeadsFromScores = () => api.post('/leads/backfill-from-scores');
export const backfillCommenterNicknames = () => api.post('/leads/backfill-commenter-nicknames');
export const fetchLead = (id: string) => api.get(`/leads/${id}`);

// ---- 评分标注 ----
export const fetchAnnotations = (params?: Record<string, string>) => api.get('/annotations', { params });

// ---- 统计 ----
export const fetchOverview = () => api.get('/stats/overview');
export const fetchTrend = (days?: number) => api.get('/stats/trend', { params: { days } });
export const fetchApiUsage = (days?: number) => api.get('/api-usage', { params: { days } });

// ---- 系统 ----
export const fetchHealth = () => api.get('/health');

// ---- 竞品配置 ----
export const fetchCompetitors = (params?: Record<string, string>) => api.get('/config/competitors', { params });
export const createCompetitor = (data: { platform: string; platform_account_id: string; nickname?: string; group_name?: string; notes?: string }) => api.post('/config/competitors', data);
export const updateCompetitor = (id: number, data: { nickname?: string; group_name?: string; notes?: string }) => api.put(`/config/competitors/${id}`, data);
export const deleteCompetitor = (id: number) => api.delete(`/config/competitors/${id}`);
export const importCompetitors = (data: { platform: string; items: { id: string; nickname?: string; group_name?: string }[] }) => api.post('/config/competitors/import', data);
export const fetchCompetitorGroups = () => api.get('/config/competitors/groups');

// ---- 关键词 ----
export const fetchKeywords = (params?: Record<string, string>) => api.get('/config/keywords', { params });
export const createKeyword = (data: { keyword: string; group_name?: string; platform?: string; notes?: string }) => api.post('/config/keywords', data);
export const updateKeyword = (id: number, data: { keyword?: string; group_name?: string; platform?: string; notes?: string }) => api.put(`/config/keywords/${id}`, data);
export const deleteKeyword = (id: number) => api.delete(`/config/keywords/${id}`);
export const fetchKeywordGroups = () => api.get('/config/keywords/groups');

// ---- 定时任务 ----
export const fetchSchedules = () => api.get('/config/schedules');
export const createSchedule = (data: { name: string; cron: string; enabled?: boolean; task_template: { task_type: string; params: Record<string, any> } }) => api.post('/config/schedules', data);
export const updateSchedule = (id: number, data: { name?: string; cron?: string; task_template?: { task_type: string; params: Record<string, any> } }) => api.put(`/config/schedules/${id}`, data);
export const deleteSchedule = (id: number) => api.delete(`/config/schedules/${id}`);
export const toggleSchedule = (id: number) => api.patch(`/config/schedules/${id}/toggle`);

// ---- TikHub Token ----
export const fetchTikhubToken = () => api.get('/config/tikhub-token');
export const updateTikhubToken = (token: string) => api.put('/config/tikhub-token', { token });

// ---- 速率限制 ----
export const fetchRpm = () => api.get('/config/rpm');
export const updateRpm = (rpm: number) => api.put('/config/rpm', { rpm });
