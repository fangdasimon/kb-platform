# ADR-004: PostgreSQL + ParadeDB 双索引，不引入专用向量库

## 状态

Accepted

## 日期

2026-12-07

## 背景

- RAG 需要两类检索：向量（语义）与 BM25（字面/编号/术语），并在上层做 RRF 融合。
- 团队只有一人，运维预算有限；v1 数据量预计 < 10 万 chunk。
- 已在本机验证：ParadeDB 镜像可建 `halfvec` 表达式 HNSW 索引与 `pg_search` BM25 索引（S3 通过）。
- 约束：检索过滤（ACL）必须下推到 SQL/ANN，不能先取 topK 再过滤。

## 决策

使用 **PostgreSQL 17 + ParadeDB 镜像**：`pgvector` 存 `halfvec` 向量并建表达式 HNSW 索引，`pg_search` 建 BM25 索引；业务数据与索引同库；ACL 作为 WHERE 条件下推。

## 备选方案

### A. Qdrant 专用向量库

- 优点：原生 HNSW、payload filter、独立扩容。
- 缺点：多一个服务；与业务数据跨库，事务与备份复杂；v1 规模用不上。
- 否决原因：v1 收益低于运维成本；保留为 v2 升级路径。

### B. Elasticsearch / OpenSearch

- 优点：BM25 + 向量一体，成熟。
- 缺点：ES8 向量是 script_score（无原生 HNSW），规模大时慢；资源占用高；已有 PG 时不划算。
- 否决原因：v1 不需要，且性能不占优。

### C. Milvus

- 优点：超大规模。
- 缺点：部署复杂（etcd/MinIO 等），单人运维负担重。
- 否决原因：明显过度设计。

### D. PG + ParadeDB（选定）

- 优点：零新增组件；事务一致；备份只做一份；S3 已验证索引可用；SQL 内可同时做 ACL 与距离过滤。
- 缺点：HNSW 索引吃内存；扩容靠升配；换引擎需要重建索引。

## 后果

- 正面：P0 只需 5 个容器；检索与权限在同一 SQL 内完成。
- 负面/代价：
  - `embeddings` 表混存多维度，必须用表达式索引 + `dimension` 过滤；ORDER BY 表达式必须与索引完全一致，否则退化为顺序扫描。
  - HNSW 需要常驻内存，PG 规格要留足。
  - 切换向量库时，KB 绑定不可改，只能新建 KB 重灌。
- 需要跟进：监控检索 P95；到百万 chunk 或 P95 > 300ms 时评估 Qdrant。
- 重新评估触发条件：> 1M chunk、检索 P95 > 300ms、或需要独立扩容。

## 参考

- SPEC §7.4；PLAN S3、T-017~T-018
- `spikes/s3-pg-indexes/`
