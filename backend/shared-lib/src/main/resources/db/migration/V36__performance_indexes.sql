-- Performance indexes for high-frequency notification inbox polling,
-- alert retry/cooldown lookups, and webhook burst evaluation scans.
CREATE INDEX IF NOT EXISTS idx_notifications_user_created
    ON notifications (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_project_created
    ON notifications (project_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notification_deliveries_retry
    ON notification_deliveries (status, retry_count);

CREATE INDEX IF NOT EXISTS idx_notification_deliveries_cooldown
    ON notification_deliveries (policy_id, channel, last_attempt_at);

CREATE INDEX IF NOT EXISTS idx_logs_project_source_ts
    ON logs (project_id, source_type, timestamp DESC);
