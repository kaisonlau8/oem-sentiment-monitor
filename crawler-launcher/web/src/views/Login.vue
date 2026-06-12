<template>
  <div class="login-wrap">
    <el-card class="login-card" shadow="hover">
      <h2>{{ pageTitle }}</h2>
      <p class="hint">{{ pageHint }}</p>
      <el-form label-width="72px" class="login-form" @submit.prevent="doPasswordLogin">
        <el-form-item label="用户名">
          <el-input v-model="username" autocomplete="username" />
        </el-form-item>
        <el-form-item label="密码">
          <el-input v-model="password" type="password" autocomplete="current-password" show-password />
        </el-form-item>
        <el-button type="primary" native-type="submit" :loading="loading" style="width: 100%">密码登录</el-button>
      </el-form>
      <el-button style="width: 100%; margin-top: 12px" :loading="passkeyLoading" @click="doPasskeyLogin">
        Passkey 登录
      </el-button>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { startAuthentication } from '@simplewebauthn/browser';
import { loginWithPassword, passkeyLoginOptions, passkeyLoginVerify } from '../api';

const route = useRoute();
const router = useRouter();
const username = ref('');
const password = ref('');
const loading = ref(false);
const passkeyLoading = ref(false);

const authContext = computed(() => {
  const c = String(route.query.context || 'console');
  return c === 'shortlink' ? 'shortlink' : 'console';
});

const pageTitle = computed(() =>
  authContext.value === 'shortlink' ? '登录 · 查看线索' : '管理员登录 · 控制台',
);

const pageHint = computed(() =>
  authContext.value === 'shortlink'
    ? '销售账号每条短链仅可打开 1 次；管理员不限次数'
    : '请使用管理员账号',
);

async function doPasswordLogin() {
  loading.value = true;
  try {
    await loginWithPassword(username.value, password.value, authContext.value);
    const next = (route.query.next as string) || '/';
    await router.replace(next);
  } catch (e: any) {
    ElMessage.error(e?.response?.data?.message || '登录失败');
  } finally {
    loading.value = false;
  }
}

async function doPasskeyLogin() {
  passkeyLoading.value = true;
  try {
    const optRes = await passkeyLoginOptions(username.value || undefined, authContext.value);
    const credential = await startAuthentication({ optionsJSON: optRes.data });
    await passkeyLoginVerify(credential, authContext.value);
    const next = (route.query.next as string) || '/';
    await router.replace(next);
  } catch (e: any) {
    ElMessage.error(e?.message || e?.response?.data?.message || 'Passkey 登录失败');
  } finally {
    passkeyLoading.value = false;
  }
}
</script>

<style scoped>
.login-wrap {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #f5f7fa;
}
.login-card {
  width: 400px;
  max-width: calc(100vw - 32px);
}
h2 {
  margin: 0 0 8px;
  text-align: center;
  font-size: 20px;
}
.hint {
  margin: 0 0 20px;
  text-align: center;
  font-size: 13px;
  color: #909399;
}
.login-form :deep(.el-form-item__content) {
  flex: 1;
}
.login-form :deep(.el-input) {
  width: 100%;
}
</style>
