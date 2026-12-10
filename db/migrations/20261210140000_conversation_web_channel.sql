-- migrate:up

-- P2 adds the web SSE channel; existing rows stay valid.
ALTER TABLE conversations DROP CONSTRAINT IF EXISTS conversations_channel_check;
ALTER TABLE conversations
    ADD CONSTRAINT conversations_channel_check CHECK (channel IN ('feishu', 'web'));

-- migrate:down

-- Keep existing web rows valid on rollback; new writes are still rejected.
ALTER TABLE conversations DROP CONSTRAINT IF EXISTS conversations_channel_check;
ALTER TABLE conversations
    ADD CONSTRAINT conversations_channel_check CHECK (channel IN ('feishu')) NOT VALID;
