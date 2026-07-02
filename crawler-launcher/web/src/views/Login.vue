<template>
  <div class="login-wrap">
    <div class="login-card">
      <div class="login-brand">
        <SkyeyeLogo class="login-brand__logo" />
        <div class="login-brand__text">
          <h1>东风天眼</h1>
          <span>舆情控制台</span>
        </div>
      </div>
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
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { startAuthentication } from '@simplewebauthn/browser';
import { loginWithPassword, passkeyLoginOptions, passkeyLoginVerify } from '../api';
import SkyeyeLogo from '../components/SkyeyeLogo.vue';

const route = useRoute();
const router = useRouter();
const username = ref('');
const password = ref('');
const loading = ref(false);
const passkeyLoading = ref(false);

const authContext = computed(() => {
  return 'console';
});

const pageHint = computed(() => '请使用管理员账号');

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
  padding: 24px;
  background:
    radial-gradient(circle at 50% 20%, rgba(64, 158, 255, 0.16) 0%, rgba(64, 158, 255, 0) 36%),
    radial-gradient(ellipse at top, #0a1929 0%, #061327 100%);
  color: #c0d4e8;
}
.login-card {
  width: 420px;
  max-width: calc(100vw - 32px);
  padding: 30px 30px 28px;
  background: rgba(16, 42, 82, 0.52);
  border: 1px solid rgba(64, 158, 255, 0.22);
  border-radius: 8px;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.04);
}
.login-brand {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  margin-bottom: 12px;
}
.login-brand__logo {
  --skyeye-logo-width: 82px;
  --skyeye-logo-height: 54px;
  --skyeye-logo-iris-size: 34px;
  flex: 0 0 auto;
}
.login-brand__text {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
h1 {
  margin: 0;
  color: #fff;
  font-size: 28px;
  line-height: 1;
  letter-spacing: 4px;
  text-shadow: 0 0 20px rgba(64, 158, 255, 0.5);
}
.login-brand__text span {
  color: #5e7a96;
  font-size: 13px;
  letter-spacing: 3px;
}
.hint {
  margin: 0 0 22px;
  text-align: center;
  font-size: 13px;
  color: #8aa6c8;
}
.login-form :deep(.el-form-item__label) {
  color: #8aa6c8;
}
.login-form :deep(.el-form-item__content) {
  flex: 1;
}
.login-form :deep(.el-input) {
  width: 100%;
}
.login-form :deep(.el-input__wrapper) {
  background: rgba(5, 17, 33, 0.72);
  border: 1px solid rgba(64, 158, 255, 0.18);
  box-shadow: none;
}
.login-form :deep(.el-input__wrapper.is-focus) {
  border-color: rgba(64, 158, 255, 0.72);
  box-shadow: 0 0 0 1px rgba(64, 158, 255, 0.18);
}
.login-form :deep(.el-input__inner) {
  color: #fff;
}
.login-card :deep(.el-button--primary) {
  background: #409eff;
  border-color: #409eff;
  box-shadow: 0 0 16px rgba(64, 158, 255, 0.24);
}
.login-card > .el-button:not(.el-button--primary) {
  background: rgba(5, 17, 33, 0.55);
  border-color: rgba(64, 158, 255, 0.22);
  color: #c0d4e8;
}
</style>
