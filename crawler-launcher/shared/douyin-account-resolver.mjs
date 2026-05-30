/**
 * 抖音账号标识解析：抖音号 / unique_id / 主页链接 → sec_uid
 */

const SEC_UID_RE = /^MS4wLjABAAAA[A-Za-z0-9_-]+$/;

export function isDouyinSecUid(id) {
  return typeof id === 'string' && SEC_UID_RE.test(id.trim());
}

/** 从用户输入中提取可搜索的账号标识 */
export function normalizeDouyinAccountInput(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';

  const userPath = s.match(/douyin\.com\/user\/([^/?#]+)/i);
  if (userPath) return decodeURIComponent(userPath[1]);

  const atMatch = s.match(/^@(.+)$/);
  if (atMatch) return atMatch[1].trim();

  return s;
}

function accountMatchesInput(user, input) {
  if (!user || !input) return false;
  const uniqueId = String(user.unique_id || '').trim();
  const shortId = String(user.short_id || '').trim();
  if (uniqueId && uniqueId === input) return true;
  if (shortId && shortId !== '0' && shortId === input) return true;
  if (String(user.uid || '').trim() === input) return true;
  return false;
}

/**
 * @param {import('./tikhub-api.mjs').default} client
 * @param {string} rawId
 * @param {{ maxCandidates?: number, signal?: AbortSignal }} [options]
 */
export async function resolveDouyinSecUid(client, rawId, options = {}) {
  const input = normalizeDouyinAccountInput(rawId);
  if (!input) throw new Error('抖音账号 ID 不能为空');

  if (isDouyinSecUid(input)) {
    return {
      sec_uid: input,
      input,
      resolved: false,
      nickname: null,
      unique_id: null,
    };
  }

  const maxCandidates = options.maxCandidates ?? 25;
  const searchResult = await client.request('douyin_user_search', { keyword: input, cursor: 0 });
  const list = searchResult.body?.data?.data?.user_list ?? [];

  if (!list.length) {
    throw new Error(`未找到抖音号「${input}」，请确认账号或改用 sec_uid`);
  }

  for (const candidate of list.slice(0, maxCandidates)) {
    const secUid = candidate.user_id || candidate.sec_uid;
    if (!secUid) continue;

    if (secUid === input) {
      return {
        sec_uid: secUid,
        input,
        resolved: true,
        nickname: candidate.nick_name || candidate.nickname || null,
        unique_id: null,
      };
    }

    const profileResult = await client.request('douyin_user_profile', { sec_user_id: secUid });
    const user = profileResult.body?.data?.user;
    if (!user) continue;

    if (accountMatchesInput(user, input)) {
      const uniqueId = String(user.unique_id || '').trim() || null;
      const shortId = String(user.short_id || '').trim();
      return {
        sec_uid: secUid,
        input,
        resolved: true,
        nickname: user.nickname || candidate.nick_name || candidate.nickname || null,
        unique_id: uniqueId,
        short_id: shortId && shortId !== '0' ? shortId : null,
      };
    }
  }

  throw new Error(`未找到抖音号「${input}」对应的 sec_uid，请确认抖音号或改用 sec_uid`);
}
