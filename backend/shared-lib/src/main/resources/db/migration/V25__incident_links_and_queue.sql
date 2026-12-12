ALTER TABLE notifications ADD COLUMN incident_id BIGINT REFERENCES incidents(id) ON DELETE SET NULL;
CREATE INDEX idx_notifications_incident ON notifications(incident_id);

-- Leave existing incidents alone. New project incidents are picked up after commit.
ALTER TABLE incidents ADD COLUMN investigation_pending BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE incidents ALTER COLUMN investigation_pending SET DEFAULT TRUE;
CREATE INDEX idx_incidents_investigation_queue ON incidents(investigation_pending, id);
