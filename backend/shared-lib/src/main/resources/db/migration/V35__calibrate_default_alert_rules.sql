-- W3.1: Calibrate V10 seeded global CPU (percent of one core) and memory (bytes) thresholds.
-- Only updates untouched V10 defaults (threshold = 1) so user overrides and scoped rules are preserved.
UPDATE alert_rules
SET threshold = 85
WHERE project_id IS NULL
  AND integration_id IS NULL
  AND resource IS NULL
  AND event_type = 'HIGH_CPU'
  AND threshold = 1;

-- 512 MiB (536,870,912 bytes; fits within signed 32-bit INT).
UPDATE alert_rules
SET threshold = 536870912
WHERE project_id IS NULL
  AND integration_id IS NULL
  AND resource IS NULL
  AND event_type = 'HIGH_MEMORY'
  AND threshold = 1;
