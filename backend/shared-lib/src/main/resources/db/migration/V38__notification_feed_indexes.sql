-- Keyset pagination and incident-group indexes justified by PostgreSQL 15 EXPLAIN (ANALYZE, BUFFERS)
-- measurements on 12,000 mixed notifications (see docs/NOTIFICATION_PERFORMANCE.md).
--
-- V36 indexes cover (user_id, created_at DESC) and (project_id, created_at DESC) without the
-- notification_id DESC tie-breaker, and V25 indexes (incident_id) without project_id or sort order.
-- These two non-redundant indexes enable ordered index scans with early LIMIT termination for
-- bounded feeds, top-1 unread AI lookup, and incident-group detail pagination.

CREATE INDEX IF NOT EXISTS idx_notifications_created_id
    ON notifications (created_at DESC, notification_id DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_project_incident_created_id
    ON notifications (project_id, incident_id, created_at DESC, notification_id DESC)
    WHERE project_id IS NOT NULL AND incident_id IS NOT NULL;
