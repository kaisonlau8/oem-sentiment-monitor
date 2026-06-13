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
          <p v-else style="margin: 4px 0">已识别全部必需配置表（竞品组、竞品账号、关键词组、关键词）</p>
          <p v-if="testResult.missing_export_tables?.length" style="margin: 4px 0; color: #e6a23c">
            缺少导出表：{{ testResult.missing_export_tables.join('、') }}
          </p>
          <p v-else style="margin: 4px 0">已识别评论导出表（评论总表）</p>
          <ul style="margin: 4px 0; padding-left: 20px">
            <li v-for="t in testResult.tables" :key="t.table_id">{{ t.name }}</li>
          </ul>
        </template>
      </el-alert>
    </el-card>

    <el-card shadow="hover" style="margin-bottom: 16px">
      <template #header>账号与 Passkey</template>
      <el-form label-width="120px" style="margin-bottom: 16px">
        <el-form-item label="注册 Passkey">
          <el-button @click="registerPasskey" :loading="passkeyRegistering">为本账号添加 Passkey</el-button>
        </el-form-item>
        <el-form-item v-if="passkeys.length" label="已注册">
          <ul style="margin: 0; padding-left: 18px">
            <li v-for="p in passkeys" :key="p.id">{{ p.device_name || 'Passkey' }}（{{ formatTime(p.created_at) }}）</li>
          </ul>
        </el-form-item>
      </el-form>
      <template v-if="isAdmin">
        <el-divider content-position="left">用户管理（管理员）</el-divider>
        <el-form :inline="true" style="margin-bottom: 12px">
          <el-form-item label="用户名">
            <el-input v-model="newUser.username" placeholder="登录名" style="width: 140px" />
          </el-form-item>
          <el-form-item label="密码">
            <el-input v-model="newUser.password" type="password" placeholder="至少 8 位" style="width: 160px" />
          </el-form-item>
          <el-form-item label="角色">
            <el-select v-model="newUser.role" style="width: 100px">
              <el-option label="用户" value="user" />
              <el-option label="管理员" value="admin" />
            </el-select>
          </el-form-item>
          <el-form-item label="备注">
            <el-input v-model="newUser.notes" placeholder="可选" style="width: 160px" />
          </el-form-item>
          <el-form-item>
            <el-button type="primary" @click="addUser" :loading="userSaving">创建用户</el-button>
          </el-form-item>
        </el-form>
        <el-table :data="users" size="small" border>
          <el-table-column prop="username" label="用户名" width="120" />
          <el-table-column prop="role" label="角色" width="80" />
          <el-table-column label="备注" min-width="160">
            <template #default="{ row }">
              <el-input
                v-model="row.notes"
                size="small"
                placeholder="如：张三、华东区"
                @change="saveUserNotes(row)"
              />
            </template>
          </el-table-column>
          <el-table-column label="Passkey" width="80" align="center">
            <template #default="{ row }">{{ row.passkey_count || 0 }}</template>
          </el-table-column>
          <el-table-column label="状态" width="70" align="center">
            <template #default="{ row }">
              <el-tag :type="row.is_active ? 'success' : 'info'" size="small">
                {{ row.is_active ? '启用' : '禁用' }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="140" fixed="right">
            <template #default="{ row }">
              <el-button link type="primary" size="small" @click="openPasswordDialog(row)">改密码</el-button>
              <el-button
                v-if="row.is_active"
                link
                type="danger"
                size="small"
                @click="removeUser(row.id)"
              >禁用</el-button>
            </template>
          </el-table-column>
        </el-table>
        <el-dialog v-model="passwordDialogVisible" title="更改密码" width="400px" destroy-on-close>
          <p style="margin: 0 0 12px; color: #606266">
            用户：<strong>{{ passwordTarget?.username }}</strong>
          </p>
          <el-form label-width="80px">
            <el-form-item label="新密码">
              <el-input
                v-model="passwordForm.password"
                type="password"
                show-password
                placeholder="至少 8 位"
                autocomplete="new-password"
              />
            </el-form-item>
          </el-form>
          <template #footer>
            <el-button @click="passwordDialogVisible = false">取消</el-button>
            <el-button type="primary" :loading="passwordSaving" @click="submitPasswordChange">保存</el-button>
          </template>
        </el-dialog>
      </template>
      <el-alert type="info" :closable="false" show-icon style="margin-top: 12px">
        <strong>管理员</strong>可登录控制台，打开短链<strong>不限次数</strong>；<strong>销售账号</strong>仅可登录短链，每条短链仅可成功打开 1 次。
        更改密码<strong>不影响</strong>已注册的 Passkey，用户仍可用 Passkey 登录。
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
        <el-form-item>
          <el-button type="primary" @click="saveShortlink" :loading="shortlinkSaving">保存</el-button>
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
import { ref, computed, onMounted } from 'vue';
import { ElMessage } from 'element-plus';
import { startRegistration } from '@simplewebauthn/browser';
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
  fetchAuthMe,
  fetchPasskeys,
  passkeyRegisterOptions,
  passkeyRegisterVerify,
  fetchUsers,
  createUser,
  deactivateUser,
  updateUser,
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
const shortlink = ref({ domain: 'link.example.com', protocol: 'https' });
const shortlinkForm = ref({ domain: 'link.example.com', protocol: 'https' });
const shortlinkSaving = ref(false);
const isAdmin = ref(false);
const passkeys = ref<{ id: string; device_name?: string; created_at: string }[]>([]);
const passkeyRegistering = ref(false);
const users = ref<any[]>([]);
const userSaving = ref(false);
const newUser = ref({ username: '', password: '', role: 'user', notes: '' });
const passwordDialogVisible = ref(false);
const passwordTarget = ref<{ id: string; username: string } | null>(null);
const passwordForm = ref({ password: '' });
const passwordSaving = ref(false);
const notesSaving = ref<Record<string, boolean>>({});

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
    const cm = res.data.comments;
    const commentMsg = cm
      ? `，评论 ${cm.synced} 条（新增 ${cm.created} / 更新 ${cm.updated}）`
      : '';
    ElMessage.success(
      `同步完成：竞品 ${c.synced} 条（跳过 ${c.skipped}），关键词 ${k.synced} 条（跳过 ${k.skipped}）${commentMsg}`,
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
    };
  } catch {}
}

async function saveShortlink() {
  shortlinkSaving.value = true;
  try {
    const domain = String(shortlinkForm.value.domain || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').replace(/\/+$/, '');
    const res = await updateShortlinkConfig({
      domain: domain || 'link.example.com',
      protocol: shortlinkForm.value.protocol,
    });
    shortlink.value = res.data;
    ElMessage.success('短链配置已保存');
  } catch (e: any) {
    ElMessage.error(e?.response?.data?.message || '保存失败');
  } finally {
    shortlinkSaving.value = false;
  }
}

async function loadAuthInfo() {
  try {
    const me = await fetchAuthMe();
    isAdmin.value = me.data.user?.role === 'admin';
    const pk = await fetchPasskeys();
    passkeys.value = pk.data;
    if (isAdmin.value) {
      const u = await fetchUsers();
      users.value = u.data;
    }
  } catch {}
}

async function registerPasskey() {
  passkeyRegistering.value = true;
  try {
    const optRes = await passkeyRegisterOptions();
    const credential = await startRegistration({ optionsJSON: optRes.data });
    await passkeyRegisterVerify(credential, '本机 Passkey');
    ElMessage.success('Passkey 已注册');
    await loadAuthInfo();
  } catch (e: any) {
    ElMessage.error(e?.message || e?.response?.data?.message || '注册失败');
  } finally {
    passkeyRegistering.value = false;
  }
}

async function addUser() {
  userSaving.value = true;
  try {
    await createUser(newUser.value);
    newUser.value = { username: '', password: '', role: 'user', notes: '' };
    ElMessage.success('用户已创建');
    await loadAuthInfo();
  } catch (e: any) {
    ElMessage.error(e?.response?.data?.message || '创建失败');
  } finally {
    userSaving.value = false;
  }
}

async function removeUser(id: string) {
  try {
    await deactivateUser(id);
    ElMessage.success('用户已禁用');
    await loadAuthInfo();
  } catch (e: any) {
    ElMessage.error(e?.response?.data?.message || '操作失败');
  }
}

function openPasswordDialog(row: { id: string; username: string }) {
  passwordTarget.value = { id: row.id, username: row.username };
  passwordForm.value = { password: '' };
  passwordDialogVisible.value = true;
}

async function submitPasswordChange() {
  if (!passwordTarget.value) return;
  if (!passwordForm.value.password || passwordForm.value.password.length < 8) {
    ElMessage.warning('密码至少 8 位');
    return;
  }
  passwordSaving.value = true;
  try {
    await updateUser(passwordTarget.value.id, { password: passwordForm.value.password });
    ElMessage.success('密码已更新');
    passwordDialogVisible.value = false;
  } catch (e: any) {
    ElMessage.error(e?.response?.data?.message || '更新失败');
  } finally {
    passwordSaving.value = false;
  }
}

async function saveUserNotes(row: { id: string; notes?: string }) {
  if (notesSaving.value[row.id]) return;
  notesSaving.value[row.id] = true;
  try {
    await updateUser(row.id, { notes: row.notes ?? '' });
    ElMessage.success('备注已保存');
  } catch (e: any) {
    ElMessage.error(e?.response?.data?.message || '保存失败');
    await loadAuthInfo();
  } finally {
    notesSaving.value[row.id] = false;
  }
}

onMounted(async () => {
  await loadTokenInfo();
  await loadFeishuConfig();
  await loadShortlinkConfig();
  await loadAuthInfo();
  try {
    const res = await fetchOverview();
    apiUsageToday.value = res.data.apiUsage?.today ?? 0;
    runningTasks.value = res.data.tasks?.running ?? 0;
  } catch {}
});
</script>
