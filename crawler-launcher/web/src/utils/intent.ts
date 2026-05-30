export const INTENT_LEVELS = ['高意向', '中意向', '弱意向', '无意向', '待复核'] as const;

export function intentTagType(level?: string | null) {
  if (level === '高意向') return 'danger';
  if (level === '中意向') return 'warning';
  if (level === '弱意向') return 'info';
  if (level === '待复核') return '';
  if (level === '无意向') return 'info';
  return 'info';
}

export function intentCountMap(rows: { intent_level: string; count: number }[] = []) {
  const map: Record<string, number> = {};
  for (const level of INTENT_LEVELS) map[level] = 0;
  for (const row of rows) {
    if (row.intent_level) map[row.intent_level] = row.count;
  }
  return map;
}

export function mapAnnotationToLeadRow(row: any) {
  const result = typeof row.result === 'string' ? JSON.parse(row.result) : (row.result || {});
  const snapshot = typeof row.input_snapshot === 'string' ? JSON.parse(row.input_snapshot) : (row.input_snapshot || {});
  const profile = snapshot.compact_profile || {};
  const comment = profile.comment || {};
  const content = profile.content || {};
  return {
    id: row.id,
    intent_level: result.intent_level,
    judgement: result.reason,
    next_action: result.next_action,
    city: result.city,
    platform: comment.platform || content.platform,
    created_at: row.created_at,
    raw: {
      comment_text: comment.text,
      lead_summary: result.lead_summary,
      score_result: result,
      commenter_nickname: comment.commenter_nickname,
    },
  };
}
