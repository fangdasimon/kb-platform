-- migrate:up

CREATE INDEX IF NOT EXISTS idx_embeddings_embedding_hnsw_1024
    ON embeddings USING hnsw ((embedding::halfvec(1024)) halfvec_cosine_ops)
    WHERE dimension = 1024;

CREATE INDEX IF NOT EXISTS idx_embeddings_bm25
    ON embeddings USING bm25 (id, content)
    WITH (
        key_field = 'id',
        text_fields = '{"content":{"tokenizer":{"type":"chinese_lindera"}}}'
    );

-- migrate:down

DROP INDEX IF EXISTS idx_embeddings_bm25;
DROP INDEX IF EXISTS idx_embeddings_embedding_hnsw_1024;
