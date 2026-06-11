/**
 * 飞书用户 OAuth（短链域登录，与 Bitable tenant_access_token 分离）
 */

import { FeishuBitableClient } from '../../shared/feishu-bitable.mjs';
import { getShortlinkConfig } from './settings-store.mjs';

const FEISHU_API = 'https://open.feishu.cn/open-apis';

export async function getShortlinkFeishuCredentials() {
  const config = await getShortlinkConfig();
  const appId = config.feishu_app_id || config.app_id;
  const appSecret = config.feishu_app_secret || config.app_secret;
  if (!appId || !appSecret) {
    throw new Error('请先在系统设置中配置短链飞书应用 App ID 与 App Secret');
  }
  return { appId, appSecret };
}

export function buildAuthorizeUrl(appId, redirectUri, state) {
  const params = new URLSearchParams({
    app_id: appId,
    redirect_uri: redirectUri,
    state,
  });
  return `${FEISHU_API}/authen/v1/authorize?${params}`;
}

export async function exchangeCodeForUser(code) {
  const { appId, appSecret } = await getShortlinkFeishuCredentials();
  const client = new FeishuBitableClient(appId, appSecret);
  const appToken = await client.getTenantAccessToken();

  const res = await fetch(`${FEISHU_API}/authen/v1/oidc/access_token`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${appToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ grant_type: 'authorization_code', code }),
  });
  const data = await res.json();
  if (data.code !== 0) {
    throw new Error(`飞书 OAuth 换票失败: ${data.msg || data.message}`);
  }
  const userAccessToken = data.data?.access_token;
  if (!userAccessToken) throw new Error('飞书 OAuth 未返回用户 access_token');

  const userRes = await fetch(`${FEISHU_API}/authen/v1/user_info`, {
    headers: { Authorization: `Bearer ${userAccessToken}` },
  });
  const userData = await userRes.json();
  if (userData.code !== 0) {
    throw new Error(`飞书用户信息获取失败: ${userData.msg || userData.message}`);
  }
  return userData.data;
}

export function isShortlinkAdmin(config, user) {
  const emails = (config.admin_emails || []).map((e) => String(e).toLowerCase().trim());
  const email = (user.email || user.enterprise_email || '').toLowerCase().trim();
  if (email && emails.includes(email)) return true;
  const openIds = (config.admin_open_ids || []).map(String);
  if (user.open_id && openIds.includes(user.open_id)) return true;
  return false;
}
