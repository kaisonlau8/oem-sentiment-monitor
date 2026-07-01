import axios from 'axios';

const api = axios.create({
  baseURL: '/api',
  timeout: 30_000,
  withCredentials: true,
});

api.interceptors.response.use(
  (res) => res,
  (error) => {
    const status = error.response?.status;
    if (status === 401 && !window.location.pathname.startsWith('/login')) {
      const next = encodeURIComponent(window.location.pathname + window.location.search);
      window.location.href = `/login?next=${next}`;
    }
    return Promise.reject(error);
  },
);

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

// ---- 评分标注 ----
export const fetchAnnotations = (params?: Record<string, string>) => api.get('/annotations', { params });

// ---- 统计 ----
export const fetchOverview = () => api.get('/stats/overview');
export const fetchTrend = (days?: number) => api.get('/stats/trend', { params: { days } });
export const fetchSentimentStats = (days?: number) => api.get('/sentiment/stats', { params: { days } });
export const exportSentimentCsv = (params?: Record<string, string>) => api.get('/sentiment/export.csv', { params, responseType: 'blob' });
export const fetchApiUsage = (days?: number) => api.get('/api-usage', { params: { days } });

// ---- 品牌分析 ----
export const fetchBrandAnalysis = () => api.get('/sentiment/brand-analysis');
export const fetchBrandInsights = () => api.get('/sentiment/brand-insights');

// ---- 品牌 ----
export const fetchBrandRegistry = () => api.get('/brands/registry');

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

// ---- 鉴权 ----
export const fetchAuthMe = () => api.get('/auth/me');
export const loginWithPassword = (username: string, password: string, context = 'console') =>
  api.post('/auth/login', { username, password, context });
export const logout = () => api.post('/auth/logout');
export const passkeyLoginOptions = (username?: string, context = 'console') =>
  api.post('/auth/passkey/login/options', username ? { username, context } : { context });
export const passkeyLoginVerify = (credential: unknown, context = 'console') =>
  api.post('/auth/passkey/login/verify', { ...(credential as object), context });
export const passkeyRegisterOptions = () => api.post('/auth/passkey/register/options');
export const passkeyRegisterVerify = (credential: unknown, device_name?: string) =>
  api.post('/auth/passkey/register/verify', { credential, device_name });
export const fetchPasskeys = () => api.get('/auth/passkeys');
export const fetchUsers = () => api.get('/auth/users');
export const createUser = (data: {
  username: string;
  password: string;
  display_name?: string;
  role?: string;
  notes?: string;
}) => api.post('/auth/users', data);
export const deactivateUser = (id: string) => api.delete(`/auth/users/${id}`);
export const updateUser = (id: string, data: { password?: string; notes?: string }) =>
  api.patch(`/auth/users/${id}`, data);
