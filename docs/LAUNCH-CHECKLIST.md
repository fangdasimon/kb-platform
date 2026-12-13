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
| 1.8 | 飞书告警已配置 | `.env` 填 `FEISHU_ALERT_WEBHOOK` + 签名 secret；relay 由 `obs` profile 启动；2026-12-12 用户确认群内收到测试告警 | ✅ |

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
| 3.6 | 5xx/首字/熔断/无答案/限流告警可达 | 6 条规则 + Alertmanager + 飞书 relay（9099）；已实测 relay 投递，用户确认群内收到 | ✅ |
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
- [x] 飞书告警已配置并验证：2026-12-12 用户确认群内收到 relay 测试消息（1.8/3.6）。
- [ ] 生产备份计划与 PITR 已开启（2.7）。
- [x] 已确认（2026-12-11）：接受“首字 P95 3s 在当前网关不可达”，按外部依赖收口（4.3）。
- [ ] 生产 `LOG_FULL_CONTENT=false`、Grafana 匿名关闭、`/metrics` 不暴露公网（1.1/3.7）。

## 已知非阻塞项（阶段报告跟踪）

- `MODEL_MAX_CONCURRENCY` 只限制建连/非流式调用；chat 流式 body 在响应头后释放槽位，不限制同时在流的 chat 数。
- 模型网关渠道 `max_concurrency=0`、上游长挂起是外部限制；建议网关侧配置超时/快速失败。
- 审阅 `prom-client` 已 deprecated（迁移 `@prometheus-io/client` 列入 backlog）。
- ~~演示库“年假”问题被探测逻辑误报为无权限~~：已修（T-064/PR #76），denied probe 现在只返回调用者不可读的文档；演示库清理了带占位向量的评测文档，问答可正常回答。

## 7. v1.1 管理端补充检查（P6，2026-12-13）

| # | 检查项 | 证据 | 结果 |
|---|---|---|---|
| 7.1 | HTTPS 入口只绑内网/loopback，TLS 终止正常 | T-058 本地 Caddy 内部 CA 冒烟 10/10；`deploy/web-entry/Caddyfile.prod` 使用部署方证书 | ✅ 本地；⚠️ 生产填 `KB_WEB_HOST`/`KB_TLS_DIR`/`WEB_ENTRY_BIND` |
| 7.2 | 飞书 OAuth 重定向 URL 与 `.env` 逐字符一致 | 飞书后台「安全设置 → 重定向 URL」登记 `https://localhost:8443/auth/feishu/callback`；真实浏览器登录成功 | ✅ 本地；⚠️ 生产域名需重新登记并发布 |
| 7.3 | 生产只接受会话 Cookie | `POST /auth/dev-login` → 404；伪造 `x-union-id` → 401；`AUTH_DEV_MODE=false` | ✅ |
| 7.4 | Secure/HttpOnly/SameSite + CSRF | HTTPS 冒烟 10/10；E2E 缺 CSRF 403 / 带 token 200 | ✅ |
| 7.5 | 平台管理员与知识管理员主流程 | Playwright 13 项：建库、上传、文档 ACL、预览、审计；知识管理员建库/范围/越权 | ✅ |
| 7.6 | 普通员工无管理入口 | E2E 登录后 `/ui/forbidden`，无主导航；API 403 由集成测试覆盖 | ✅ |
| 7.7 | 安全头/CSP 不破坏 SPA | API 中间件 + Caddy；`/health`、`/ui/`、assets 均带头；E2E 无 CSP console error | ✅ |
| 7.8 | 部署与排障文档 | RUNBOOK §2.9–§2.12 | ✅ |
| 7.9 | 上线后监控 | P5 生产 ACL 7 天监控 + v1.1 登录/审计/5xx 告警 | ⚠️ 上线后执行 |
| 7.10 | T-059 试点/审计看板（可选） | 用户 2026-12-13 决定不做 | ☐ 不做（可选） |

上线前需用户/部署方确认：

- [ ] 生产 `KB_WEB_HOST`、内网 IP、证书路径；确认 `web-entry` 不绑公网。
- [ ] 飞书后台为生产域名登记重定向 URL 并发布版本；更新 `.env` 的 `FEISHU_OAUTH_REDIRECT_URI`。
- [ ] 平台管理员/知识管理员组已分配真实员工；普通员工不加入管理组。
- [ ] `TRUST_PROXY` 使用精确反代网段；`api:3000` 不直接暴露。
- [ ] 上线后跑 `pnpm acl:pilot:audit`（P5 欠账）与 30 分钟观察（错误率、登录、5xx）。
