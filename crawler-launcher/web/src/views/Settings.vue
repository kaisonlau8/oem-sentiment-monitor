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
          <el-input-number v-model="settings.rpm" :min="1" :max="100" />
          <span style="margin-left: 8px">RPM</span>
        </el-form-item>
        <el-form-item>
          <el-button type="primary" @click="saveSettings">保存</el-button>
        </el-form-item>
      </el-form>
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
        <el-divider content-position="left">用户管理</el-divider>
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
              <el-input v-model="row.notes" size="small" placeholder="备注" @change="saveUserNotes(row)" />
            </template>
          </el-table-column>
          <el-table-column label="Passkey" width="90" align="center">
            <template #default="{ row }">{{ row.passkey_count || 0 }}</template>
          </el-table-column>
          <el-table-column label="状态" width="80" align="center">
            <template #default="{ row }">
              <el-tag :type="row.is_active ? 'success' : 'info'" size="small">
                {{ row.is_active ? '启用' : '禁用' }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="140" fixed="right">
            <template #default="{ row }">
              <el-button link type="primary" size="small" @click="openPasswordDialog(row)">改密码</el-button>
              <el-button v-if="row.is_active" link type="danger" size="small" @click="removeUser(row.id)">禁用</el-button>
            </template>
          </el-table-column>
        </el-table>
      </template>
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

    <el-dialog v-model="passwordDialogVisible" title="更改密码" width="400px" destroy-on-close>
      <p style="margin: 0 0 12px; color: #606266">
        用户：<strong>{{ passwordTarget?.username }}</strong>
      </p>
      <el-form label-width="80px">
        <el-form-item label="新密码">
          <el-input v-model="passwordForm.password" type="password" show-password placeholder="至少 8 位" autocomplete="new-password" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="passwordDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="passwordSaving" @click="submitPasswordChange">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { ElMessage } from 'element-plus';
import { startRegistration } from '@simplewebauthn/browser';
import {
  fetchOverview,
  fetchTikhubToken,
  updateTikhubToken,
  fetchRpm,
  updateRpm,
  fetchAuthMe,
  fetchPasskeys,
  passkeyRegisterOptions,
  passkeyRegisterVerify,
  fetchUsers,
  createUser,
  deactivateUser,
  updateUser,
} from '../api';

const settings = ref({ token: '', rpm: 90 });
const tokenPrefix = ref('');
const apiUsageToday = ref(0);
const runningTasks = ref(0);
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
  await loadAuthInfo();
  try {
    const res = await fetchOverview();
    apiUsageToday.value = res.data.apiUsage?.today ?? 0;
    runningTasks.value = res.data.tasks?.running ?? 0;
  } catch {}
});
</script>
