import { createHash } from 'node:crypto';

// ---- 通用工具函数（复用自 tikhub_importer）----

export function get(obj, path) {
  let current = obj;
  for (const key of path) {
    if (current == null) return undefined;
    current = current[key];
  }
  return current;
}

export function s(value) {
  if (value === null || value === undefined || value === '') return null;
  return String(value);
}

export function n(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function bool(value) {
  if (value === null || value === undefined || value === '') return null;
  return Boolean(value);
}

export function toTs(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') {
    const asNumber = Number(value);
    if (Number.isFinite(asNumber) && value.trim() !== '') return toTs(asNumber);
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  if (typeof value === 'number') {
    const millis = value > 10_000_000_000 ? value : value * 1000;
    const date = new Date(millis);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  return null;
}

export function jsonb(value) {
  return value === undefined ? null : JSON.stringify(value);
}

export function sha256(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

/** 统一平台取值：xhs → xiaohongshu */
export function normalizePlatform(platform) {
  const p = String(platform || '').trim().toLowerCase();
  if (p === 'xhs' || p === 'xiaohongshu') return 'xiaohongshu';
  if (p === 'dy' || p === 'douyin') return 'douyin';
  return p || 'unknown';
}

/** API 筛选小红书时兼容历史 xhs 数据 */
export function platformFilterSql(column, platform, idx) {
  if (platform === 'xiaohongshu') {
    return {
      sql: `${column} in ($${idx}, $${idx + 1})`,
      values: ['xiaohongshu', 'xhs'],
      nextIdx: idx + 2,
    };
  }
  return { sql: `${column} = $${idx}`, values: [platform], nextIdx: idx + 1 };
}

/** 去掉抖音 API 返回的「IP属地：」前缀，仅保留地区名 */
export function formatIpLocation(value) {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value).trim();
  const match = text.match(/^IP属地[：:]\s*(.+)$/);
  return match ? match[1].trim() : text;
}

/** 线索/评分展示用城市：列值 → Agent → 帖子 → 评论者 IP 属地 */
export function resolveLeadCity({
  city,
  scoreCity,
  ruleDetectedCity,
  contentCity,
  commenterIpLocation,
} = {}) {
  for (const candidate of [city, scoreCity, ruleDetectedCity, contentCity, formatIpLocation(commenterIpLocation)]) {
    if (candidate === null || candidate === undefined) continue;
    const text = String(candidate).trim();
    if (text) return text;
  }
  return null;
}

export function truncateTitle(text) {
  if (!text) return null;
  return String(text).slice(0, 120);
}

/** 小红书笔记外链：无 xsec_token 时浏览器常 404 或空壳页 */
export function buildXhsNoteUrl(noteId, xsecToken, { xsecSource = 'pc_search' } = {}) {
  const id = s(noteId);
  if (!id) return null;
  const url = new URL(`https://www.xiaohongshu.com/explore/${id}`);
  const token = s(xsecToken);
  if (token) {
    url.searchParams.set('xsec_token', token);
    if (xsecSource) url.searchParams.set('xsec_source', xsecSource);
  }
  return url.toString();
}

/** 按平台解析可点击原帖链接（小红书会拼接 xsec_token） */
export function resolveContentUrl(row) {
  if (!row) return null;
  const platform = normalizePlatform(row.platform);
  if (platform === 'xiaohongshu') {
    const noteId = s(row.platform_content_id) || extractXhsNoteId(row.canonical_url);
    if (!noteId) return s(row.canonical_url);
    return buildXhsNoteUrl(noteId, row.xsec_token) || s(row.canonical_url);
  }
  return s(row.canonical_url);
}

function extractXhsNoteId(url) {
  const text = s(url);
  if (!text) return null;
  const match = text.match(/xiaohongshu\.com\/(?:explore|discovery\/item|search_result)\/([0-9a-f]+)/i);
  return match?.[1] ?? null;
}

export function firstUrl(value) {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value[0] || null;
  if (Array.isArray(value.url_list)) return value.url_list[0] || null;
  if (value.url) return firstUrl(value.url);
  return null;
}

export function firstNestedStreamUrl(value) {
  if (!value) return null;
  for (const stream of Object.values(value)) {
    if (typeof stream === 'string') return stream;
  }
  return null;
}

export function parseJsonString(value) {
  if (!value || typeof value !== 'string') return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export function pickSearchContext(row) {
  return {
    card_id: row?.card_id,
    data_id: row?.data_id,
    type: row?.type,
    log: row?.log,
  };
}

export function xhsNoteMetrics(note) {
  return {
    comment_count: note.comments_count,
    like_count: note.liked_count ?? note.likes,
    nice_count: note.nice_count,
    shared_count: note.shared_count ?? note.share_count,
    collected_count: note.collected_count,
    view_count: note.view_count,
    click_score: note.click_score,
  };
}
