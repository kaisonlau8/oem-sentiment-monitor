-- 关闭 legacy llm_jobs 队列：处理 v1 comment_intent pending 历史影子状态
-- 执行：docker exec -i leadshunter-postgres psql -U leadshunter -d leadshunter < crawler-launcher/server/db/migrations/20260613_close_legacy_llm_jobs_queue.sql

BEGIN;

SELECT 'before_status' AS section, status, count(*)
FROM llm_jobs
GROUP BY status
ORDER BY status;

WITH latest_exact AS (
  SELECT DISTINCT ON (subject_table, subject_id, task_type, prompt_version)
    subject_table,
    subject_id,
    task_type,
    prompt_version,
    model,
    created_at
  FROM llm_annotations
  ORDER BY subject_table, subject_id, task_type, prompt_version, created_at DESC
),
updated_exact AS (
  UPDATE llm_jobs j
  SET
    status = 'done',
    model = COALESCE(e.model, j.model),
    finished_at = COALESCE(j.finished_at, e.created_at),
    error = COALESCE(j.error, 'closed by matching annotation')
  FROM latest_exact e
  WHERE j.status = 'pending'
    AND j.job_type = 'comment_intent'
    AND COALESCE(j.prompt_version, '') = 'v1'
    AND j.subject_table = e.subject_table
    AND j.subject_id = e.subject_id
    AND j.job_type = e.task_type
    AND COALESCE(j.prompt_version, '') = COALESCE(e.prompt_version, '')
  RETURNING j.id
)
SELECT 'updated_exact_done' AS section, count(*) FROM updated_exact;

WITH latest_any_annotation AS (
  SELECT DISTINCT ON (subject_table, subject_id, task_type)
    subject_table,
    subject_id,
    task_type,
    prompt_version,
    model,
    created_at
  FROM llm_annotations
  ORDER BY subject_table, subject_id, task_type, created_at DESC
),
updated_superseded AS (
  UPDATE llm_jobs j
  SET
    status = 'skipped',
    model = COALESCE(a.model, j.model),
    finished_at = COALESCE(j.finished_at, a.created_at),
    error = concat(
      'legacy llm_job superseded by annotation prompt_version=',
      COALESCE(a.prompt_version, '<null>'),
      '; job prompt_version=',
      COALESCE(j.prompt_version, '<null>')
    )
  FROM latest_any_annotation a
  WHERE j.status = 'pending'
    AND j.job_type = 'comment_intent'
    AND COALESCE(j.prompt_version, '') = 'v1'
    AND j.subject_table = a.subject_table
    AND j.subject_id = a.subject_id
    AND j.job_type = a.task_type
  RETURNING j.id
)
SELECT 'updated_superseded_skipped' AS section, count(*) FROM updated_superseded;

WITH updated_legacy_disabled AS (
  UPDATE llm_jobs j
  SET
    status = 'skipped',
    finished_at = COALESCE(j.finished_at, now()),
    error = COALESCE(
      j.error,
      'legacy llm_jobs queue disabled on 2026-06-13; current scoring source is /api/comments'
    )
  WHERE j.status = 'pending'
    AND j.job_type = 'comment_intent'
    AND COALESCE(j.prompt_version, '') = 'v1'
  RETURNING j.id
)
SELECT 'updated_legacy_disabled_skipped' AS section, count(*) FROM updated_legacy_disabled;

SELECT 'after_status' AS section, status, count(*)
FROM llm_jobs
GROUP BY status
ORDER BY status;

SELECT 'comments_without_any_annotation' AS section, count(*)
FROM comments c
WHERE NOT EXISTS (
  SELECT 1
  FROM llm_annotations a
  WHERE a.subject_table = 'comments'
    AND a.subject_id = c.id
    AND a.task_type = 'comment_intent'
);

COMMIT;
