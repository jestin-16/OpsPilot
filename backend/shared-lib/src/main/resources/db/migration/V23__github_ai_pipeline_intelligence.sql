-- Phase 2 Step 1: Pull Request / Pull Logs, GitHub Actions job/step summaries,
-- and AI error root-cause & remediation mapping on pipeline runs and notifications.

CREATE TABLE IF NOT EXISTS pull_request_logs (
    id            BIGSERIAL PRIMARY KEY,
    project_id    BIGINT REFERENCES projects(id) ON DELETE CASCADE,
    pr_number     INTEGER NOT NULL,
    title         VARCHAR(512) NOT NULL,
    state         VARCHAR(50) NOT NULL,
    author        VARCHAR(255) NOT NULL,
    source_branch VARCHAR(255) NOT NULL,
    target_branch VARCHAR(255) NOT NULL,
    head_sha      VARCHAR(255),
    html_url      VARCHAR(512),
    body_summary  TEXT,
    checks_status VARCHAR(50),
    additions     INTEGER,
    deletions     INTEGER,
    changed_files INTEGER,
    merged_at     TIMESTAMP,
    updated_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_pull_request_logs_project_updated
    ON pull_request_logs (project_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_pull_request_logs_head_sha
    ON pull_request_logs (head_sha);

ALTER TABLE pipeline_runs ADD COLUMN IF NOT EXISTS workflow_name VARCHAR(255);
ALTER TABLE pipeline_runs ADD COLUMN IF NOT EXISTS html_url VARCHAR(512);
ALTER TABLE pipeline_runs ADD COLUMN IF NOT EXISTS jobs_summary_json TEXT;
ALTER TABLE pipeline_runs ADD COLUMN IF NOT EXISTS ai_error_category VARCHAR(255);
ALTER TABLE pipeline_runs ADD COLUMN IF NOT EXISTS ai_root_cause TEXT;
ALTER TABLE pipeline_runs ADD COLUMN IF NOT EXISTS ai_remediation TEXT;
ALTER TABLE pipeline_runs ADD COLUMN IF NOT EXISTS ai_analyzed_at TIMESTAMP;

ALTER TABLE notifications ADD COLUMN IF NOT EXISTS title VARCHAR(512);
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS ai_explanation TEXT;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS ai_remediation TEXT;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS pipeline_run_id BIGINT;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS project_id BIGINT;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS source_type VARCHAR(100);
