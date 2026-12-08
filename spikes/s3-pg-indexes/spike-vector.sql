-- S3a: 向量索引（halfvec 表达式索引 + HNSW）
-- 运行方式见 ../README.md
\set ON_ERROR_STOP on

CREATE EXTENSION IF NOT EXISTS vector;

DROP TABLE IF EXISTS spike_emb;
CREATE TABLE spike_emb (
  id        bigserial PRIMARY KEY,
  dim       int       NOT NULL,
  embedding halfvec,
  content   text      NOT NULL
);

-- 造 3 条互相正交的 1024 维数据：第 1/2/3 维分别为 1，其余为 0
-- 注意：不能只改同一维的系数，余弦相似度看不出差别。
WITH vec AS (
  SELECT pos,
         ('[' || array_to_string(
           array_agg(CASE WHEN g = pos THEN 1::real ELSE 0::real END ORDER BY g), ','
         ) || ']')::halfvec AS v
  FROM generate_series(1, 3) AS pos,
       generate_series(1, 1024) AS g
  GROUP BY pos
)
INSERT INTO spike_emb (dim, embedding, content)
SELECT 1024, vec.v, doc.content
FROM vec
JOIN (VALUES
  (1, '年假有几天，员工年假天数按工龄计算'),
  (2, '出差住宿标准：一线城市每晚 700 元'),
  (3, '补充医疗保险覆盖住院、门诊和部分自费药')
) AS doc(pos, content) ON doc.pos = vec.pos;

-- 关键验证：表达式索引能否建出来（与 WeKnora 的写法一致）
CREATE INDEX spike_emb_hnsw ON spike_emb
  USING hnsw ((embedding::halfvec(1024)) halfvec_cosine_ops)
  WHERE dim = 1024;

ANALYZE spike_emb;

-- 期望：id=1 的 sim=1.0000 排第一；id=2/3 为 0.0000
WITH q AS (
  SELECT ('[' || array_to_string(
            array_agg(CASE WHEN g = 1 THEN 1::real ELSE 0::real END ORDER BY g), ','
          ) || ']')::halfvec(1024) AS v
  FROM generate_series(1, 1024) AS g
)
SELECT id,
       round((1 - (embedding::halfvec(1024) <=> (SELECT v FROM q)))::numeric, 4) AS sim
FROM spike_emb
WHERE dim = 1024
ORDER BY embedding::halfvec(1024) <=> (SELECT v FROM q)
LIMIT 3;
