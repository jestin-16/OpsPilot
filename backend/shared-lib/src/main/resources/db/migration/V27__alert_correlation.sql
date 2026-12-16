-- Only new alerts explicitly queued by a producer need cross-service delivery.
ALTER TABLE alerts ADD COLUMN correlation_pending BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE alerts ADD COLUMN correlation_failed_at TIMESTAMP;
ALTER TABLE alerts ADD COLUMN incident_id BIGINT REFERENCES incidents(id) ON DELETE SET NULL;
CREATE INDEX idx_alerts_pending ON alerts(correlation_pending, id);
CREATE INDEX idx_alerts_incident ON alerts(incident_id);
