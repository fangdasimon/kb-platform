-- migrate:up

-- Retention cleanup selects by created_at only; without these the daily
-- batched deletes would seq-scan the whole table.
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at
    ON audit_logs (created_at);

CREATE INDEX IF NOT EXISTS idx_conversations_created_at
    ON conversations (created_at);

-- migrate:down

DROP INDEX IF EXISTS idx_conversations_created_at;
DROP INDEX IF EXISTS idx_audit_logs_created_at;
