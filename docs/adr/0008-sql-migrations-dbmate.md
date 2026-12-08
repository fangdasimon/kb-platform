# ADR-008: 纯 SQL 迁移（dbmate）+ Prisma Client

## 状态

Accepted

## 日期

2026-12-08

## 背景

- SPEC §7.3 和 ADR-004 要求 `embeddings` 上有 `halfvec` 表达式 HNSW 索引与 `pg_search` BM25 索引，这两类对象只能写原生 SQL。
- T-004 先用 Prisma 7.10.1 做了能力验证：
  - Prisma 能正确生成 `UUID[]`、`halfvec`、`smallint`、`timestamptz` 列；
  - `prisma migrate deploy` 可以应用含原生索引的迁移；
  - 但 `prisma migrate dev` 会把 schema 中没有声明的 HNSW/BM25/GIN 索引视为「schema 之外的对象」，要求新建迁移（等价于删除它们）。长期开发会反复踩坑，且容易误删索引。
- 备选方案 `dbmate`/`node-pg-migrate` 在 PLAN T-004 中已作为前置授权。

## 决策

1. **迁移使用 dbmate 2.38.2，纯 SQL 文件放在 `db/migrations/`**。
2. `pnpm migrate` = `dbmate up`（带 migration lock）；`pnpm migrate:status` = `dbmate status`。
3. **Prisma 只负责 Client 生成和 CRUD**，不再使用 Prisma Migrate。`prisma/schema.prisma` 是客户端投影，不是 schema 事实源。
4. 迁移文件是 schema 的事实源；Prisma schema 变更与 SQL 迁移必须在同一变更中同步。
5. Prisma Client 使用 `@prisma/adapter-pg` + `pg` 连接 PostgreSQL（Prisma 7 要求显式 driver adapter）。

## 备选方案

### A. Prisma Migrate + 原生 SQL 索引（否决）

- 优点：单一工具，RUNBOOK 不用改。
- 否决原因：`migrate dev` 会把原生索引当成 drift，要求删索引；`migrate deploy` 虽可用，但开发流程不可持续。

### B. Prisma Migrate + 手写 SQL + 只用 deploy（否决）

- 优点：不新增工具。
- 否决原因：仍保留 `migrate dev` 这个「一跑就可能生成破坏性迁移」的陷阱；Prisma schema 与 SQL 容易漂移。

### C. node-pg-migrate（否决）

- 优点：npm 依赖，CI 安装简单。
- 否决原因：迁移主体是 JS/TS 包装 SQL，不如 dbmate 的纯 SQL 直观；对 HNSW/BM25 这类 DDL 没有额外价值。

### D. dbmate + Prisma Client（选定）

- 优点：迁移就是可 review 的 SQL；原生索引/扩展直接写；Prisma 只做类型化 CRUD。
- 缺点：新增 dbmate 二进制依赖；Prisma schema 需手工与 SQL 保持同步。

## 后果

- 正面：HNSW/BM25/GIN/扩展都能直写 SQL；迁移文件可逐行 review；Prisma 不再制造 drift。
- 负面/代价：
  - 本地需要 `brew install dbmate`；CI 安装固定版本 2.38.2 的二进制。
  - 新表/列必须同时改 SQL 迁移和 `prisma/schema.prisma`；`pnpm verify` 只验证客户端类型，不验证两者一致。
  - 不再使用 `prisma migrate dev`；文档和评审必须明确这一点。
- 需要跟进：
  - RUNBOOK §4/§6 已改为 dbmate 命令。
  - T-017/T-018 直接使用 `db/migrations/20261208101000_search_indexes.sql` 建好的索引。
  - 每次迁移后在 staging/CI 跑两遍 `pnpm migrate`，第二遍必须 no-op。

## 参考

- SPEC §7.3；ADR-004；PLAN T-004
- Prisma 7.10.1 能力验证（本地 `kb_t004_spike`，验证后删除）
- dbmate 2.38.2
