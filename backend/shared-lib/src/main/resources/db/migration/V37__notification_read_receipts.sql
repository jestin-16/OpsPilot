-- Per-user read receipts for broadcast notifications (notifications.user_id IS NULL).
-- Private notifications (notifications.user_id IS NOT NULL) continue using notifications.is_read,
-- preserving existing private read history.
--
-- Historical broadcast flags (user_id IS NULL AND is_read = TRUE):
-- The original reader's identity was not recorded on notifications, so this migration does not
-- fabricate receipt rows or attribute reads to any user. It leaves notifications.is_read untouched.
-- Per-user broadcast read state is determined exclusively from notification_read_receipts, so
-- previously flagged broadcasts appear unread to each viewer until that viewer marks them read.
CREATE TABLE IF NOT EXISTS notification_read_receipts (
    notification_id BIGINT NOT NULL REFERENCES notifications(notification_id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    read_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (notification_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_notification_read_receipts_user
    ON notification_read_receipts (user_id, notification_id);
