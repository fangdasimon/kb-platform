-- migrate:up

-- Retention cleanup selects by created_at only; without these the daily
-- batched deletes would seq-scan the whole table.
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at
    ON audit_logs (created_at);

-- Message-level retention: old messages are pruned even inside an active
-- conversation, so a long-lived chat keeps its recent messages.
CREATE INDEX IF NOT EXISTS idx_messages_created_at
    ON messages (created_at);

-- migrate:down

DROP INDEX IF EXISTS idx_messages_created_at;
DROP INDEX IF EXISTS idx_audit_logs_created_at;
