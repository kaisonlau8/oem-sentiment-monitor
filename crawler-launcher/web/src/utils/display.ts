/** 去掉「IP属地：」前缀，仅展示地区名 */
export function formatIpLocation(value?: string | null): string {
  if (!value) return '-';
  const text = String(value).trim();
  if (!text) return '-';
  const match = text.match(/^IP属地[：:]\s*(.+)$/);
  return match ? match[1].trim() : text;
}

/** 线索/评分城市展示：列值 → Agent → 规则 → 帖子 → 评论者 IP */
export function resolveLeadCity(row: {
  city?: string | null;
  raw?: {
    score_result?: { city?: string | null };
  } | null;
  commenter_ip_location?: string | null;
  content_city?: string | null;
  rule_detected_city?: string | null;
}): string {
  const scoreCity = row.raw?.score_result?.city;
  for (const candidate of [
    row.city,
    scoreCity,
    row.rule_detected_city,
    row.content_city,
    formatIpLocation(row.commenter_ip_location),
  ]) {
    if (candidate === null || candidate === undefined) continue;
    const text = String(candidate).trim();
    if (text && text !== '-') return text;
  }
  return '-';
}
