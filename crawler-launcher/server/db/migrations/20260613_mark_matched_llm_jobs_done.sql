-- 一次性回填：将已有 llm_annotations 精确匹配的 pending llm_jobs 标为 done
-- 匹配键：subject_table + subject_id + job_type/task_type + prompt_version（不放宽版本）
-- 执行：docker exec -i leadshunter-postgres psql -U leadshunter -d leadshunter < crawler-launcher/server/db/migrations/20260613_mark_matched_llm_jobs_done.sql

BEGIN;

UPDATE llm_jobs j
SET
  status = 'done',
  model = coalesce(a.model, j.model),
  finished_at = coalesce(j.finished_at, a.created_at)
FROM llm_annotations a
WHERE j.status = 'pending'
  AND j.subject_table = a.subject_table
  AND j.subject_id = a.subject_id
  AND j.job_type = a.task_type
  AND coalesce(j.prompt_version, '') = coalesce(a.prompt_version, '');

-- 核查：各状态数量
SELECT status, count(*) FROM llm_jobs GROUP BY status ORDER BY status;

-- 核查：仍有 annotation 但 job 仍为 pending（含 prompt_version 不一致的遗留）
SELECT count(*) AS remaining_pending_with_annotation
FROM llm_jobs j
WHERE j.status = 'pending'
  AND EXISTS (
    SELECT 1
    FROM llm_annotations a
    WHERE a.subject_table = j.subject_table
      AND a.subject_id = j.subject_id
      AND a.task_type = j.job_type
  );

COMMIT;
