ALTER TABLE analysis_runs
  ALTER COLUMN review_id DROP NOT NULL,
  ADD COLUMN source_type TEXT NOT NULL DEFAULT 'pull_request'
    CHECK (source_type IN ('pull_request', 'working_tree', 'staged', 'branch', 'commit_range')),
  ADD COLUMN change_context JSONB,
  ADD COLUMN quality_gates JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE analysis_runs
  ADD CONSTRAINT local_runs_require_context
  CHECK (source_type = 'pull_request' OR change_context IS NOT NULL);
