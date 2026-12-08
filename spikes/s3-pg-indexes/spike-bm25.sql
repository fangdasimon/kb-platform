-- S3b: BM25 索引（ParadeDB pg_search + 中文分词）
-- 依赖 spike-vector.sql 已创建 spike_emb 表
\set ON_ERROR_STOP on

DO $$ BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_search;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_search extension not creatable: %', SQLERRM;
  END;
END $$;

-- 关键验证：中文分词 tokenizer 的 BM25 索引能否建出来
CREATE INDEX IF NOT EXISTS spike_emb_bm25 ON spike_emb
  USING bm25 (id, content)
  WITH (key_field='id', text_fields='{"content":{"tokenizer":{"type":"chinese_lindera"}}}');

-- 期望：命中 id=1（年假那条），且分数为正值
SELECT id, round(paradedb.score(id)::numeric, 4) AS bm25
FROM spike_emb
WHERE content ||| '年假'
ORDER BY paradedb.score(id) DESC
LIMIT 5;

-- 再验证一个不该命中的词（期望 0 行）
SELECT count(*) AS should_be_zero
FROM spike_emb
WHERE content ||| '火箭发射';
