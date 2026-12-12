ALTER TABLE docker_log_sources ADD COLUMN success_target NUMERIC(6,3)
    CHECK (success_target > 0 AND success_target < 100);
