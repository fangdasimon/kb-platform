# v1 上线检查清单（T-044）

日期：2026-12-11
代码：`feat/t-044-launch`（基于 T-043 合并后的 main）
环境：本机 Docker Compose + 本机模型网关；生产部署时按同一清单复核。

> 图例：✅ 已验证；⚠️ 代码/本地已完成，生产部署需填值或确认；☐ 未完成/待用户。

## 1. 配置与密钥

| # | 检查项 | 证据 | 结果 |
|---|---|---|---|
| 1.1 | `LOG_FULL_CONTENT=false` | compose `x-api-env` 默认 false；`docker compose exec api printenv LOG_FULL_CONTENT` → `false` | ✅ |
| 1.2 | Sentry 未配置时完全关闭，且不发送请求/身份/正文 | `SENTRY_DSN` 为空；`sentry.spec` 覆盖 disabled + scrubbing；SDK `dataCollection` 关闭 header/cookie/body/query/genAI | ✅ |
| 1.3 | Langfuse mask | 代码/依赖中无 Langfuse SDK（`grep -c langfuse package.json` = 0），无出站追踪内容；N/A | ✅ |
| 1.4 | `.env` 不入库且权限 600 | `.gitignore` 含 `.env`；`ls -l .env` 显示 `-rw-------`（600） | ✅ |
| 1.5 | 仓库无真实密钥 | 全仓扫描仅 `spikes/` 占位符；`.env.example` 全为示例值 | ✅ |
| 1.6 | 飞书 App Secret / 模型 / DB / S3 密钥已轮换且仅存 `.env` | 用户确认（上线前在服务器执行轮换并验证） | ⚠️ 待用户确认 |
| 1.7 | 对象存储桶私有；预签名 TTL ≤ 2h | `MAX_PRESIGN_TTL_SECONDS=7200`，默认 3600；MinIO 未配置匿名策略 | ✅ |
| 1.8 | 飞书告警已配置 | `.env` 填 `FEISHU_ALERT_WEBHOOK`（+ 签名 secret 或用关键词）；relay 由 `obs` profile 启动；未填时仅页面可见 | ⚠️ 待用户填值 |

## 2. 数据与权限

| # | 检查项 | 证据 | 结果 |
|---|---|---|---|
| 2.1 | 空库迁移成功、重复执行幂等 | `pnpm migrate` 连续两次；`migrate:status` → `Applied: 6`、`Pending: 0` | ✅ |
| 2.2 | 备份恢复演练通过 | `docs/evals/runs/2026-12-11-p4-t042-backup-restore.md`：13 表行数一致；索引迁移后复测 2068ms、Pending 0、6 migrations | ✅ |
| 2.3 | 权限回归 UC-2/4/5 | `pnpm test:acl` 3、`test:kb` 17、`test:org` 9、`test:qa` 12 全过；T-043 eval permission 5/5、leaks 0 | ✅ |
| 2.4 | 越权用例（正向+反向） | ACL 集成测试同库两篇不同 ACL；eval c041–c045 拒绝；T-043 permission=1.0 | ✅ |
| 2.5 | 保留清理 dry-run 通过，默认关闭 | `pnpm retention:cleanup` → eligible 0；合成 2 审计/2 条旧消息 apply 后删除；活跃会话保留近期消息，空旧会话被清理；`RETENTION_CLEANUP_ENABLED=false` | ✅ |
| 2.6 | 保留索引已建 | migration `20261211190000`：`idx_audit_logs_created_at`、`idx_messages_created_at` | ✅ |
| 2.7 | 生产备份计划（每日 02:00、保留 14 天 + 月度） | RUNBOOK §6；cron/托管备份在生产配置 | ⚠️ 部署时配置 |

## 3. 可观测与告警

| # | 检查项 | 证据 | 结果 |
|---|---|---|---|
| 3.1 | `/health` 正常 | `curl /health` → 200 | ✅ |
| 3.2 | Prometheus 抓取 | `kb-api`/`kb-worker` targets 均 `up` | ✅ |
| 3.3 | 告警规则加载 | `promtool check rules` 6 条；`/api/v1/rules` 6 条；Alertmanager healthy（9093），Prometheus 已连接 | ✅ |
| 3.4 | 看板可用 | Grafana UID `kb-platform`，13 面板（4 黄金信号 + 业务 + 韧性） | ✅ |
| 3.5 | 日志带 request_id、无 PII | T-039/040 evidence；`qa_answer_completed` 只含 hash/length | ✅ |
| 3.6 | 5xx/首字/熔断/无答案/限流告警可达 | 6 条规则 + Alertmanager + 飞书 relay（9099）；配置 `FEISHU_ALERT_WEBHOOK` 后群内可收 | ⚠️ 待 webhook |
| 3.7 | 生产关闭 Grafana 匿名 Admin | RUNBOOK §2.5：`GRAFANA_ANONYMOUS_ENABLED=false` | ⚠️ 部署时确认 |

## 4. 容量与质量

| # | 检查项 | 证据 | 结果 |
|---|---|---|---|
| 4.1 | 50 并发错误率 ≤1% | 最佳干净轮 0/200（0%） | ✅ |
| 4.2 | 完整回答 P95 <20s | 最佳轮 17.8s | ✅ |
| 4.3 | 首字 P95 <3s | 最佳轮 16.6s；单请求 5.25s；用户已于 2026-12-11 确认按外部网关依赖收口（§6 已勾选） | ⚠️ 未达成（已接受） |
| 4.4 | eval 未回退 >3% | T-043 vs T-039：recall -2.05%、MRR -2.09%、引用 -2.35%（均 <3%） | ✅ |
| 4.5 | 注入/拒答 | T-043 injection 1.0、refusal 1.0；权限 5/5 | ✅ |
| 4.6 | 容量测试后恢复生产默认 | `RATE_LIMIT_ENABLED=true`、`DB_POOL_MAX=10`、`MODEL_MAX_CONCURRENCY=8` 已重建 | ✅ |

## 5. 发布与回滚

| # | 检查项 | 证据 | 结果 |
|---|---|---|---|
| 5.1 | compose 配置有效 | 默认 + `--profile obs` `config --quiet` 通过 | ✅ |
| 5.2 | 回滚路径 | 上一镜像重启（RUNBOOK §5）；迁移 forward-only，回退走备份恢复 | ✅ |
| 5.3 | RUNBOOK 最新 | 本分支包含 §2.5–§2.8、§6–§9 | ✅ |
| 5.4 | CI 全绿 | PR checks：verify/db/queue/storage/ingest/docreader | ✅ |
| 5.5 | 发布后观察 30 分钟 | 生产发布时执行（错误率、P95、队列、模型错误率） | ☐ 部署时 |

## 6. 上线前必须由用户确认/填写

- [ ] 飞书 App Secret 已在开放平台轮换，服务器 `.env` 已更新并验证（1.6）。
- [ ] `FEISHU_ALERT_WEBHOOK`（+ 签名 secret 或关键词）已填，飞书群收到测试告警（1.8/3.6）。
- [ ] 生产备份计划与 PITR 已开启（2.7）。
- [x] 已确认（2026-12-11）：接受“首字 P95 3s 在当前网关不可达”，按外部依赖收口（4.3）。
- [ ] 生产 `LOG_FULL_CONTENT=false`、Grafana 匿名关闭、`/metrics` 不暴露公网（1.1/3.7）。

## 已知非阻塞项（阶段报告跟踪）

- `MODEL_MAX_CONCURRENCY` 只限制建连/非流式调用；chat 流式 body 在响应头后释放槽位，不限制同时在流的 chat 数。
- 模型网关渠道 `max_concurrency=0`、上游长挂起是外部限制；建议网关侧配置超时/快速失败。
- 审阅 `prom-client` 已 deprecated（迁移 `@prometheus-io/client` 列入 backlog）。
- 演示库“年假”问题被探测逻辑误报为无权限（P3 行为，需用户决策）。
