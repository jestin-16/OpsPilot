-- Adds bounded lease columns for concurrent-safe retry claims and a partial composite
-- index so retry eligibility filtering happens before LIMIT without scanning IN_APP,
-- delivered, cancelled, permanently failed, or exhausted delivery rows.
ALTER TABLE notification_deliveries
    ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMP,
    ADD COLUMN IF NOT EXISTS claim_token VARCHAR(64),
    ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMP;

CREATE INDEX IF NOT EXISTS idx_notification_deliveries_retry_eligible
    ON notification_deliveries (last_attempt_at ASC NULLS FIRST, id ASC)
    WHERE status IN ('FAILED', 'RETRYING')
      AND COALESCE(retry_count, 0) < 3
      AND channel <> 'IN_APP';
