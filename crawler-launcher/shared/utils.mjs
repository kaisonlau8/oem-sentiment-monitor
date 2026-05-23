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

export function truncateTitle(text) {
  if (!text) return null;
  return String(text).slice(0, 120);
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
