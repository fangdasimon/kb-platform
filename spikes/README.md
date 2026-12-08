# Spike：P0 前的三个方案级验证

> 目的：把 PLAN §7.1 的 3 个"不成立就要改方案"的风险，在写业务代码前验证掉。
> 预计总耗时：**30~60 分钟**（原估 1.5 天）。
> 三个全过 → 直接开 T-001；任一失败 → 按 PLAN §7.1 的备选方案改。

## 前置

- Docker 可用；本地 WeKnora 的 `postgres`、`docreader` 容器在运行
- Node.js 22+
- 飞书自建应用已发布（你已完成）

## S1：Node → docreader gRPC

```bash
cd spikes/s1-docreader-grpc
npm i

# 另一个终端：把 docreader 的 50051 临时发布到宿主机（在 WeKnora-main 目录）
docker compose -f docker-compose.yml -f /绝对路径/kb-platform-starter/spikes/docker-compose.spike.yml up -d docreader

# 回到 spike 目录，用一个真实 PDF 跑
DOCREADER_ADDR=localhost:50051 node index.mjs ~/Downloads/员工手册.pdf
```

**期望**：
```
[ok] docreader reachable: version=... commit=...
[ok] parsed in ...ms; markdown=... chars; images=...
--- preview (first 300 chars) ---
# ...
```

**失败**：`Cannot find package 'docreader'` 或 `UNIMPLEMENTED` → proto 与镜像不匹配。按 PLAN §7.1 处理（从镜像取 proto 重新生成 / 加 REST 包装）。

## S2：飞书长连接 + 去重

```bash
cd spikes/s2-feishu-ws
npm i
FEISHU_APP_ID=cli_xxx FEISHU_APP_SECRET=xxx node index.mjs
```

**期望**：
```
[ok] credentials valid; tenant_access_token ttl=...
[ok] WS client started...
[event] id=... duplicate=false type=text chat=... content=...
```

**测试重连**：断网 30 秒再恢复，再发一条消息。期望日志出现重连、进程不崩、消息仍能收到。

**测试去重**：飞书在未 ack 时会重投同一 `event_id`；脚本里的 `duplicate=true` 就是防护生效。无法稳定人为触发时，至少确认代码路径存在（同一 id 第二次会打印 true）。

## S3：PG 向量索引 + BM25 索引

借用 WeKnora 的 ParadeDB 容器执行（不发布端口）：

```bash
cd /path/WeKnora-main
docker compose exec -T postgres psql -U postgres -d WeKnora \
  -f - < /path/kb-platform-starter/spikes/s3-pg-indexes/spike-vector.sql

docker compose exec -T postgres psql -U postgres -d WeKnora \
  -f - < /path/kb-platform-starter/spikes/s3-pg-indexes/spike-bm25.sql
```

**期望**：
- vector：`CREATE INDEX` 成功；查询输出 `id=1 sim=1.0000` 且排第一
- bm25：`CREATE INDEX` 成功；`年假` 命中 id=1 且分数 > 0；`火箭发射` 返回 0

**清理**（重要，别留在 WeKnora 库）：
```bash
docker compose exec -T postgres psql -U postgres -d WeKnora -c "DROP TABLE IF EXISTS spike_emb;"
```

**失败**：
- `type "halfvec" does not exist` → pgvector 版本旧，换 ParadeDB 镜像
- `operator does not exist: text ||| unknown` → `pg_search` 未安装，确认镜像
- `chinese_lindera` 报错 → 分词器名变了，查 `pg_search` 当前版本文档

## 结论记录

跑完把结果填到 `docs/PLAN.md` §7.1 的"结论"列（或直接在任务 T-001 之前加一行备注）：

| Spike | 结果 | 用时 | 备注 |
|---|---|---|---|
| S1 | ✅ 通过（2026-12-07） | ~2 min | docreader 0.9.1 / commit 71c32af；md 解析 15ms、1301 字符；临时端口已恢复 |
| S2 | ✅ 通过（握手） | ~1 min | 凭证有效（ttl 7199s）；`event-dispatch is ready`；`ws client ready`。事件投递待第一条真实消息 |
| S3 | ✅ 通过（2026-12-07） | ~5 min | 临时库 `spike_s3`，验证后已删除；HNSW + BM25 均创建成功；正交向量 sim=1/0/0；`年假` 命中、`火箭发射` 0 行 |

> S3 第一次跑时发现测试数据设计有误（同方向不同长度，余弦全为 1），已修正为正交向量。这也是为什么 Spike 要真跑，而不是纸面推演。
