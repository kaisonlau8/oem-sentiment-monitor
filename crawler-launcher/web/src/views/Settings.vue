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

    <el-card shadow="hover" style="margin-bottom: 16px">
      <template #header>
        <div style="display: flex; justify-content: space-between; align-items: center">
          <span>飞书多维表格</span>
          <el-tag v-if="feishu.last_sync_at" type="info" size="small">
            上次同步：{{ formatTime(feishu.last_sync_at) }}
          </el-tag>
        </div>
      </template>
      <el-form label-width="120px">
        <el-form-item label="App ID">
          <el-input v-model="feishuForm.app_id" placeholder="飞书应用 App ID" />
        </el-form-item>
        <el-form-item label="App Secret">
          <el-input
            v-model="feishuForm.app_secret"
            type="password"
            show-password
            placeholder="输入新 Secret 以更新（留空则不修改）"
          />
          <span style="font-size: 12px; color: #999; margin-top: 4px">
            当前：{{ feishu.has_app_secret ? feishu.app_secret_prefix : '未配置' }}
          </span>
        </el-form-item>
        <el-form-item label="多维表格链接">
          <el-input
            v-model="feishuForm.bitable_url"
            placeholder="https://xxx.feishu.cn/base/..."
          />
          <span v-if="feishu.app_token" style="font-size: 12px; color: #999; margin-top: 4px">
            App Token：{{ feishu.app_token }}
          </span>
        </el-form-item>

        <el-divider content-position="left">定时同步</el-divider>
        <el-form-item label="启用定时同步">
          <el-switch v-model="feishuForm.sync_schedule_enabled" />
        </el-form-item>
        <template v-if="feishuForm.sync_schedule_enabled">
          <el-form-item label="同步频率">
            <el-select v-model="cronPreset" style="width: 220px" @change="applyCronPreset">
              <el-option label="每小时整点" value="0 * * * *" />
              <el-option label="每 6 小时" value="0 */6 * * *" />
              <el-option label="每天 09:00" value="0 9 * * *" />
              <el-option label="每天 18:00" value="0 18 * * *" />
              <el-option label="每天指定时间" value="daily" />
              <el-option label="自定义 Cron" value="custom" />
            </el-select>
          </el-form-item>
          <el-form-item v-if="cronPreset === 'daily'" label="执行时间">
            <el-time-picker
              v-model="dailyTime"
              format="HH:mm"
              value-format="HH:mm"
              placeholder="选择时间"
              style="width: 220px"
              @change="applyDailyTime"
            />
          </el-form-item>
          <el-form-item v-if="cronPreset === 'custom'" label="Cron 表达式">
            <el-input v-model="feishuForm.sync_cron" placeholder="如：0 9 * * *（每天 9:00）" style="width: 220px" />
          </el-form-item>
          <el-form-item label="执行说明">
            <span style="font-size: 13px; color: #909399">{{ cronDescription }}</span>
          </el-form-item>
          <el-form-item v-if="feishu.sync_next_run_at" label="下次同步">
            <span>{{ formatTime(feishu.sync_next_run_at) }}</span>
          </el-form-item>
          <el-form-item v-if="feishu.sync_last_error" label="上次错误">
            <span style="color: #f56c6c; font-size: 13px">{{ feishu.sync_last_error }}</span>
          </el-form-item>
        </template>

        <el-form-item>
          <el-button type="primary" @click="saveFeishu" :loading="feishuSaving">保存</el-button>
          <el-button @click="doTestFeishu" :loading="feishuTesting">测试连接</el-button>
          <el-button type="success" @click="doSyncAll" :loading="feishuSyncing">同步全部</el-button>
        </el-form-item>
      </el-form>

      <el-alert
        v-if="testResult"
        :title="testResult.ok ? '连接成功' : '连接失败'"
        :type="testResult.ok ? 'success' : 'error'"
        :closable="false"
        style="margin-top: 8px"
      >
        <template v-if="testResult.ok">
          <p v-if="testResult.missing_tables?.length" style="margin: 4px 0">
            缺少数据表：{{ testResult.missing_tables.join('、') }}
          </p>
          <p v-else style="margin: 4px 0">已识别全部必需数据表（竞品组、竞品账号、关键词组、关键词）</p>
          <ul style="margin: 4px 0; padding-left: 20px">
            <li v-for="t in testResult.tables" :key="t.table_id">{{ t.name }}</li>
          </ul>
        </template>
      </el-alert>
    </el-card>

    <el-card shadow="hover" style="margin-bottom: 16px">
      <template #header>阅后即焚短链</template>
      <el-form label-width="140px">
        <el-form-item label="短链域名">
          <el-input v-model="shortlinkForm.domain" placeholder="link.example.com" style="width: 320px" />
          <span style="font-size: 12px; color: #999; margin-top: 4px; display: block">
            短链格式：{{ shortlinkPreview }}
          </span>
        </el-form-item>
        <el-form-item label="协议">
          <el-radio-group v-model="shortlinkForm.protocol">
            <el-radio value="https">https</el-radio>
            <el-radio value="http">http</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="飞书 App ID">
          <el-input v-model="shortlinkForm.feishu_app_id" placeholder="短链登录专用飞书应用" style="width: 320px" />
        </el-form-item>
        <el-form-item label="飞书 App Secret">
          <el-input
            v-model="shortlinkForm.feishu_app_secret"
            type="password"
            show-password
            placeholder="留空则不修改"
            style="width: 320px"
          />
          <span style="font-size: 12px; color: #999; margin-top: 4px; display: block">
            当前：{{ shortlink.has_feishu_app_secret ? shortlink.feishu_app_secret_prefix : '未配置' }}
          </span>
        </el-form-item>
        <el-form-item label="OAuth 回调地址">
          <el-input
            v-model="shortlinkForm.oauth_redirect_uri"
            placeholder="留空则自动：{协议}://{域名}/api/shortlink/oauth/feishu/callback"
            style="width: 420px"
          />
        </el-form-item>
        <el-form-item label="管理员邮箱">
          <el-input
            v-model="shortlinkForm.admin_emails_text"
            type="textarea"
            :rows="2"
            placeholder="每行一个或逗号分隔；管理员打开短链不限次数"
            style="width: 420px"
          />
        </el-form-item>
        <el-form-item>
          <el-button type="primary" @click="saveShortlink" :loading="shortlinkSaving">保存</el-button>
        </el-form-item>
      </el-form>
      <el-alert type="info" :closable="false" show-icon>
        短链域使用<strong>飞书登录</strong>鉴权，与控制台 Cloudflare Access 分离。非管理员每个短链仅可成功打开 1 次（阅后即焚）。
      </el-alert>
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
import { ref, computed, onMounted } from 'vue';
import { ElMessage } from 'element-plus';
import {
  fetchOverview,
  fetchTikhubToken,
  updateTikhubToken,
  fetchRpm,
  updateRpm,
  fetchFeishuConfig,
  updateFeishuConfig,
  testFeishuConnection,
  syncFromFeishu,
  fetchShortlinkConfig,
  updateShortlinkConfig,
} from '../api';

const settings = ref({ token: '', rpm: 30 });
const tokenPrefix = ref('');
const apiUsageToday = ref(0);
const runningTasks = ref(0);

const CRON_PRESETS = ['0 * * * *', '0 */6 * * *', '0 9 * * *', '0 18 * * *'];

const feishu = ref({
  app_id: '',
  has_app_secret: false,
  app_secret_prefix: '',
  bitable_url: '',
  app_token: '',
  last_sync_at: null as string | null,
  sync_schedule_enabled: false,
  sync_cron: '0 9 * * *',
  sync_next_run_at: null as string | null,
  sync_last_run_at: null as string | null,
  sync_last_error: null as string | null,
});
const feishuForm = ref({
  app_id: '',
  app_secret: '',
  bitable_url: '',
  sync_schedule_enabled: false,
  sync_cron: '0 9 * * *',
});
const cronPreset = ref('0 9 * * *');
const dailyTime = ref('09:00');
const shortlink = ref({
  domain: 'link.example.com',
  protocol: 'https',
  has_feishu_app_secret: false,
  feishu_app_secret_prefix: '',
  feishu_app_id: '',
  oauth_redirect_uri: '',
  admin_emails: [] as string[],
});
const shortlinkForm = ref({
  domain: 'link.example.com',
  protocol: 'https',
  feishu_app_id: '',
  feishu_app_secret: '',
  oauth_redirect_uri: '',
  admin_emails_text: '',
});
const shortlinkSaving = ref(false);

const shortlinkPreview = computed(() => {
  const proto = shortlinkForm.value.protocol || 'https';
  const domain = shortlinkForm.value.domain || 'link.example.com';
  return `${proto}://${domain}/p/{code}`;
});

const feishuSaving = ref(false);
const feishuTesting = ref(false);
const feishuSyncing = ref(false);
const testResult = ref<any>(null);

const cronDescription = computed(() => {
  const expr = feishuForm.value.sync_cron.trim();
  const parts = expr.split(/\s+/);
  if (parts.length !== 5) return '格式：分 时 日 月 周';
  const [min, hour, dom, mon, dow] = parts;
  if (min === '0' && hour === '*' && dom === '*' && mon === '*' && dow === '*') return '每小时整点执行';
  if (min === '0' && hour.startsWith('*/') && dom === '*' && mon === '*' && dow === '*') {
    return `每 ${hour.slice(2)} 小时执行`;
  }
  if (min === '0' && hour !== '*' && dom === '*' && mon === '*' && dow === '*') {
    return `每天 ${hour.padStart(2, '0')}:00 执行`;
  }
  if (min !== '*' && hour !== '*' && dom === '*' && mon === '*' && dow === '*') {
    return `每天 ${hour.padStart(2, '0')}:${min.padStart(2, '0')} 执行`;
  }
  return `Cron: ${expr}`;
});

function detectCronPreset(cron: string) {
  if (CRON_PRESETS.includes(cron)) return cron;
  const parts = cron.trim().split(/\s+/);
  if (parts.length === 5 && parts[2] === '*' && parts[3] === '*' && parts[4] === '*') {
    return 'daily';
  }
  return 'custom';
}

function applyCronPreset() {
  if (cronPreset.value === 'daily') {
    applyDailyTime(dailyTime.value);
    return;
  }
  if (cronPreset.value === 'custom') return;
  feishuForm.value.sync_cron = cronPreset.value;
}

function applyDailyTime(time?: string) {
  const value = time || dailyTime.value || '09:00';
  const [hour, minute] = value.split(':');
  feishuForm.value.sync_cron = `${parseInt(minute, 10)} ${parseInt(hour, 10)} * * *`;
}

function initScheduleForm(cron: string) {
  feishuForm.value.sync_cron = cron || '0 9 * * *';
  const preset = detectCronPreset(feishuForm.value.sync_cron);
  cronPreset.value = preset;
  if (preset === 'daily') {
    const [min, hour] = feishuForm.value.sync_cron.split(/\s+/);
    dailyTime.value = `${hour.padStart(2, '0')}:${min.padStart(2, '0')}`;
  }
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
}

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

async function loadFeishuConfig() {
  try {
    const res = await fetchFeishuConfig();
    feishu.value = res.data;
    feishuForm.value = {
      app_id: res.data.app_id || '',
      app_secret: '',
      bitable_url: res.data.bitable_url || '',
      sync_schedule_enabled: Boolean(res.data.sync_schedule_enabled),
      sync_cron: res.data.sync_cron || '0 9 * * *',
    };
    initScheduleForm(feishuForm.value.sync_cron);
  } catch {}
}

async function saveFeishu() {
  feishuSaving.value = true;
  try {
    if (feishuForm.value.sync_schedule_enabled && cronPreset.value === 'daily') {
      applyDailyTime();
    }
    const payload: Record<string, string | boolean> = {
      app_id: feishuForm.value.app_id,
      bitable_url: feishuForm.value.bitable_url,
      sync_schedule_enabled: feishuForm.value.sync_schedule_enabled,
      sync_cron: feishuForm.value.sync_cron,
    };
    if (feishuForm.value.app_secret) {
      payload.app_secret = feishuForm.value.app_secret;
    }
    const res = await updateFeishuConfig(payload);
    feishu.value = res.data;
    feishuForm.value.app_secret = '';
    initScheduleForm(res.data.sync_cron || feishuForm.value.sync_cron);
    ElMessage.success('飞书配置已保存');
  } catch (e: any) {
    ElMessage.error(e?.response?.data?.message || '保存失败');
  } finally {
    feishuSaving.value = false;
  }
}

async function doTestFeishu() {
  feishuTesting.value = true;
  testResult.value = null;
  try {
    const res = await testFeishuConnection();
    testResult.value = { ok: true, ...res.data };
    if (res.data.missing_tables?.length) {
      ElMessage.warning(`连接成功，但缺少数据表：${res.data.missing_tables.join('、')}`);
    } else {
      ElMessage.success('飞书连接测试成功');
    }
  } catch (e: any) {
    testResult.value = { ok: false };
    ElMessage.error(e?.response?.data?.message || '连接测试失败');
  } finally {
    feishuTesting.value = false;
  }
}

async function doSyncAll() {
  feishuSyncing.value = true;
  try {
    const res = await syncFromFeishu('all');
    const c = res.data.competitors;
    const k = res.data.keywords;
    ElMessage.success(
      `同步完成：竞品 ${c.synced} 条（跳过 ${c.skipped}），关键词 ${k.synced} 条（跳过 ${k.skipped}）`,
    );
    await loadFeishuConfig();
  } catch (e: any) {
    ElMessage.error(e?.response?.data?.message || '同步失败');
  } finally {
    feishuSyncing.value = false;
  }
}

async function loadShortlinkConfig() {
  try {
    const res = await fetchShortlinkConfig();
    shortlink.value = res.data;
    shortlinkForm.value = {
      domain: res.data.domain || 'link.example.com',
      protocol: res.data.protocol || 'https',
      feishu_app_id: res.data.feishu_app_id || '',
      feishu_app_secret: '',
      oauth_redirect_uri: res.data.oauth_redirect_uri || '',
      admin_emails_text: (res.data.admin_emails || []).join('\n'),
    };
  } catch {}
}

async function saveShortlink() {
  shortlinkSaving.value = true;
  try {
    const admin_emails = shortlinkForm.value.admin_emails_text
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const payload: Record<string, unknown> = {
      domain: shortlinkForm.value.domain,
      protocol: shortlinkForm.value.protocol,
      feishu_app_id: shortlinkForm.value.feishu_app_id,
      oauth_redirect_uri: shortlinkForm.value.oauth_redirect_uri,
      admin_emails,
    };
    if (shortlinkForm.value.feishu_app_secret) {
      payload.feishu_app_secret = shortlinkForm.value.feishu_app_secret;
    }
    const res = await updateShortlinkConfig(payload as any);
    shortlink.value = res.data;
    shortlinkForm.value.feishu_app_secret = '';
    ElMessage.success('短链配置已保存');
  } catch (e: any) {
    ElMessage.error(e?.response?.data?.message || '保存失败');
  } finally {
    shortlinkSaving.value = false;
  }
}

onMounted(async () => {
  await loadTokenInfo();
  await loadFeishuConfig();
  await loadShortlinkConfig();
  try {
    const res = await fetchOverview();
    apiUsageToday.value = res.data.apiUsage?.today ?? 0;
    runningTasks.value = res.data.tasks?.running ?? 0;
  } catch {}
});
</script>
