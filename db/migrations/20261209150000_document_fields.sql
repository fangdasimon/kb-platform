-- migrate:up

ALTER TABLE documents
    ADD COLUMN IF NOT EXISTS content_md5 text,
    ADD COLUMN IF NOT EXISTS size_bytes bigint,
    ADD COLUMN IF NOT EXISTS page_count integer,
    ADD COLUMN IF NOT EXISTS progress smallint NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS error_code text,
    ADD COLUMN IF NOT EXISTS error_message text;

-- Documents completed before this migration should not report 0%.
UPDATE documents SET progress = 100 WHERE status = 'completed';

ALTER TABLE documents DROP CONSTRAINT IF EXISTS ck_documents_progress;
ALTER TABLE documents
    ADD CONSTRAINT ck_documents_progress CHECK (progress BETWEEN 0 AND 100);

ALTER TABLE documents DROP CONSTRAINT IF EXISTS ck_documents_size_bytes;
ALTER TABLE documents
    ADD CONSTRAINT ck_documents_size_bytes CHECK (size_bytes IS NULL OR size_bytes >= 0);

ALTER TABLE documents DROP CONSTRAINT IF EXISTS ck_documents_page_count;
ALTER TABLE documents
    ADD CONSTRAINT ck_documents_page_count CHECK (page_count IS NULL OR page_count > 0);

CREATE UNIQUE INDEX IF NOT EXISTS uq_documents_kb_md5
    ON documents (kb_id, content_md5) WHERE content_md5 IS NOT NULL;

-- migrate:down

DROP INDEX IF EXISTS uq_documents_kb_md5;

ALTER TABLE documents DROP CONSTRAINT IF EXISTS ck_documents_page_count;
ALTER TABLE documents DROP CONSTRAINT IF EXISTS ck_documents_size_bytes;
ALTER TABLE documents DROP CONSTRAINT IF EXISTS ck_documents_progress;

ALTER TABLE documents DROP COLUMN IF EXISTS error_message;
ALTER TABLE documents DROP COLUMN IF EXISTS error_code;
ALTER TABLE documents DROP COLUMN IF EXISTS progress;
ALTER TABLE documents DROP COLUMN IF EXISTS page_count;
ALTER TABLE documents DROP COLUMN IF EXISTS size_bytes;
ALTER TABLE documents DROP COLUMN IF EXISTS content_md5;
