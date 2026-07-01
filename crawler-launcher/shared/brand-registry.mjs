/**
 * 东风 OEM 品牌关系注册表
 * 用于品牌声量统计、帖子筛选与 Agent 规则兜底的品牌归一化。
 *
 * 东风系依据东风汽车集团公开品牌架构（2025-2026）：
 * - 高端/越野：岚图、猛士
 * - 奕派科技：奕派/eπ、风神、纳米（纳米并入奕派序列）
 * - 其他自主：启辰、东风风行、东风小康、奕境（华为合作）
 * - 合资：东风日产、东风本田、东风英菲尼迪等
 *
 * 极氪（吉利）、智己（上汽）、极狐（北汽）等不属于东风系。
 */

/** @typedef {'dongfeng' | 'competitor' | 'other'} BrandGroup */

/** @type {Array<{ canonical: string, group: BrandGroup, aliases?: string[] }>} */
export const BRAND_ENTRIES = [
  // —— 东风系 · 自主乘用车 ——
  { canonical: '岚图', group: 'dongfeng', aliases: ['岚图汽车', 'VOYAH', 'Voyah', 'voyah'] },
  { canonical: '猛士', group: 'dongfeng', aliases: ['猛士科技', 'M-Hero', 'MHERO', '东风猛士'] },
  { canonical: '风神', group: 'dongfeng', aliases: ['东风风神', 'Aeolus', 'aeolus'] },
  { canonical: '奕派', group: 'dongfeng', aliases: ['东风奕派', 'eπ', 'epi', 'EPi', '奕派科技', '东风奕派科技'] },
  { canonical: '纳米', group: 'dongfeng', aliases: ['东风纳米', 'Nammi', 'nammi'] },
  { canonical: '奕境', group: 'dongfeng', aliases: ['东风奕境'] },
  { canonical: '启辰', group: 'dongfeng', aliases: ['Venucia', 'venucia', '东风启辰'] },
  { canonical: '东风风行', group: 'dongfeng', aliases: ['风行', 'Fengxing'] },
  { canonical: '东风小康', group: 'dongfeng', aliases: ['小康', 'DFSK', 'dfsk'] },
  { canonical: '东风', group: 'dongfeng', aliases: ['东风汽车', '东风集团', '东风汽车集团'] },
  // —— 东风系 · 合资 ——
  { canonical: '东风日产', group: 'dongfeng', aliases: ['日产', 'Nissan', 'nissan', 'Dongfeng Nissan'] },
  { canonical: '东风本田', group: 'dongfeng', aliases: ['本田', 'Honda', 'honda', 'Dongfeng Honda'] },
  { canonical: '东风英菲尼迪', group: 'dongfeng', aliases: ['英菲尼迪', 'Infiniti', 'infiniti'] },
  { canonical: '神龙汽车', group: 'dongfeng', aliases: ['东风标致', '东风雪铁龙', '标致', '雪铁龙', 'Peugeot', 'Citroën'] },
  // —— 竞品（主流新能源/自主） ——
  { canonical: '极氪', group: 'competitor', aliases: ['Zeekr', 'zeekr', '极氪汽车'] },
  { canonical: '智己', group: 'competitor', aliases: ['IM', 'IM智己', '智己汽车'] },
  { canonical: '极狐', group: 'competitor', aliases: ['ARCFOX', 'arcfox', '极狐汽车'] },
  { canonical: '理想', group: 'competitor', aliases: ['理想汽车', 'Li Auto', 'LIAUTO'] },
  { canonical: '蔚来', group: 'competitor', aliases: ['NIO', 'nio', '蔚来汽车'] },
  { canonical: '小鹏', group: 'competitor', aliases: ['XPeng', 'xpeng', '小鹏汽车'] },
  { canonical: '比亚迪', group: 'competitor', aliases: ['BYD', 'byd'] },
  { canonical: '特斯拉', group: 'competitor', aliases: ['Tesla', 'tesla'] },
  { canonical: '吉利', group: 'competitor', aliases: ['吉利汽车', 'Geely', 'geely'] },
  { canonical: '长安', group: 'competitor', aliases: ['长安汽车', 'Changan'] },
  { canonical: '长城', group: 'competitor', aliases: ['长城汽车', 'Great Wall'] },
  { canonical: '哈弗', group: 'competitor', aliases: ['Haval', 'haval'] },
  { canonical: '领克', group: 'competitor', aliases: ['Lynk & Co', 'Lynk', 'lynk'] },
  { canonical: '问界', group: 'competitor', aliases: ['AITO', 'aito', '问界汽车'] },
  { canonical: '小米汽车', group: 'competitor', aliases: ['小米', 'Xiaomi EV'] },
  { canonical: '华为', group: 'competitor', aliases: ['鸿蒙智行'] },
  { canonical: '阿维塔', group: 'competitor', aliases: ['Avatr', 'avatr'] },
  { canonical: '零跑', group: 'competitor', aliases: ['Leapmotor', 'leapmotor'] },
  { canonical: '深蓝', group: 'competitor', aliases: ['Deepal', 'deepal'] },
];

const GROUP_LABELS = {
  dongfeng: '东风系',
  competitor: '竞品',
  other: '其他',
};

/** @type {Map<string, { canonical: string, group: BrandGroup, label: string }>} */
let aliasMap;

function ensureAliasMap() {
  if (aliasMap) return aliasMap;
  aliasMap = new Map();
  for (const entry of BRAND_ENTRIES) {
    const meta = { canonical: entry.canonical, group: entry.group, label: GROUP_LABELS[entry.group] };
    aliasMap.set(normalizeKey(entry.canonical), meta);
    for (const alias of entry.aliases || []) {
      aliasMap.set(normalizeKey(alias), meta);
    }
  }
  return aliasMap;
}

function normalizeKey(value) {
  return String(value || '').trim().toLowerCase();
}

/**
 * @param {string} raw
 * @returns {{ canonical: string, group: BrandGroup, label: string, is_dongfeng: boolean, is_competitor: boolean }}
 */
export function resolveBrand(raw) {
  const key = normalizeKey(raw);
  if (!key) {
    return { canonical: '', group: 'other', label: GROUP_LABELS.other, is_dongfeng: false, is_competitor: false };
  }
  const hit = ensureAliasMap().get(key);
  if (hit) {
    return {
      canonical: hit.canonical,
      group: hit.group,
      label: hit.label,
      is_dongfeng: hit.group === 'dongfeng',
      is_competitor: hit.group === 'competitor',
    };
  }
  return {
    canonical: String(raw).trim(),
    group: 'other',
    label: GROUP_LABELS.other,
    is_dongfeng: false,
    is_competitor: false,
  };
}

/** @param {string} raw */
export function isDongfengBrand(raw) {
  return resolveBrand(raw).is_dongfeng;
}

/** @param {string} raw */
export function isCompetitorBrand(raw) {
  return resolveBrand(raw).is_competitor;
}

/** @param {string[]} brands */
export function normalizeBrandList(brands) {
  const seen = new Set();
  const result = [];
  for (const raw of brands || []) {
    const resolved = resolveBrand(raw);
    if (!resolved.canonical || seen.has(resolved.canonical)) continue;
    seen.add(resolved.canonical);
    result.push(resolved.canonical);
  }
  return result;
}

/** @param {string} text */
export function matchBrandsInText(text) {
  const haystack = String(text || '');
  if (!haystack) return [];
  const found = [];
  const seen = new Set();
  for (const entry of BRAND_ENTRIES) {
    const candidates = [entry.canonical, ...(entry.aliases || [])];
    for (const candidate of candidates) {
      if (!candidate || !haystack.includes(candidate)) continue;
      if (seen.has(entry.canonical)) break;
      seen.add(entry.canonical);
      found.push(entry.canonical);
      break;
    }
  }
  return found;
}

/** 帖子是否涉及东风系（按提及品牌判断，而非整帖 is_dongfeng_related 标记） */
export function isPostDongfengRelated(brands) {
  return (brands || []).some((brand) => isDongfengBrand(brand));
}

/** @returns {Array<{ canonical: string, group: BrandGroup, label: string, aliases: string[] }>} */
export function listBrandRegistry() {
  return BRAND_ENTRIES.map((entry) => ({
    canonical: entry.canonical,
    group: entry.group,
    label: GROUP_LABELS[entry.group],
    aliases: entry.aliases || [],
  }));
}

/** @returns {string[]} */
export function listDongfengMatchKeys() {
  ensureAliasMap();
  return [...aliasMap.entries()]
    .filter(([, meta]) => meta.group === 'dongfeng')
    .map(([key]) => key);
}

/** @returns {string[]} */
export function listCompetitorMatchKeys() {
  ensureAliasMap();
  return [...aliasMap.entries()]
    .filter(([, meta]) => meta.group === 'competitor')
    .map(([key]) => key);
}

/** 构建 SQL：帖子 brands_mentioned 是否含东风系品牌 */
export function sqlBrandsMentionDongfeng(brandJsonExpr = `coalesce(latest.result->'brands_mentioned', '[]'::jsonb)`) {
  return `exists (
    select 1
    from jsonb_array_elements_text(${brandJsonExpr}) as dongfeng_brand(value)
    where lower(trim(dongfeng_brand.value)) = any($__DONGFENG_KEYS__::text[])
  )`;
}

/** @param {Record<string, unknown>} row */
export function enrichBrandVolumeRow(row) {
  const resolved = resolveBrand(row.brand);
  return {
    ...row,
    brand: resolved.canonical || row.brand,
    brand_group: resolved.group,
    brand_group_label: resolved.label,
    is_dongfeng_brand: resolved.is_dongfeng,
    is_competitor_brand: resolved.is_competitor,
  };
}
