# 运行手册（RUNBOOK）

> 目标形态：单机 Docker Compose（`api` / `worker` / `postgres` / `redis` / `minio` / `docreader`）。
> 命令中的 `deploy/compose.yml`、镜像名、脚本名以 P0 落地为准；本文件先定义流程与判定标准。

---

## 1. 环境

| 环境 | 用途 | 地址 | 数据库 | 备注 |
|---|---|---|---|---|
| dev | 本地开发 | http://localhost:3000 | compose 内 PG | `LOG_FULL_CONTENT=true` 允许 |
| staging | 预发 | 待定 | 独立库 | 与生产同构；迁移先在这里跑 |
| prod | 生产 | 待定 | 独立库 | `LOG_FULL_CONTENT=false` 强制 |

---

## 2. 密钥与配置

| 变量 | 用途 | 来源 | 轮换 |
|---|---|---|---|
| `FEISHU_APP_ID` / `FEISHU_APP_SECRET` | 飞书应用 | 开放平台 | 泄露立即轮换 |
| `MODEL_API_KEY` | 模型网关 | ogllmapi | 90 天 |
| `CHAT_MODEL` / `RERANK_MODEL` / `EMBEDDING_MODEL` / `EMBEDDING_DIM` | 模型与向量维度 | 模型网关 | 升级前跑 eval |
| `QA_KB_ID` | P0 问答限定的知识库 UUID | 部署时写入 | 随 demo 库变更 |
| `DATABASE_URL` | PostgreSQL | 部署时生成 | 密码 90 天 |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | MinIO/对象存储 | 部署时生成 | 90 天 |
| `JWT_SECRET` | 会话签名 | `openssl rand -hex 32` | 泄露立即轮换 |
| `LANGFUSE_PUBLIC_KEY` / `SECRET_KEY` | 追踪 | Langfuse Cloud | 按需 |
| `SENTRY_DSN` | 错误追踪 | Sentry | 按需 |
| `SENTRY_ENVIRONMENT` / `APP_RELEASE` | Sentry 环境与版本 | 部署时写入 | 随发布变更 |
| `LOG_FULL_CONTENT` | 是否记录全文 | 手写 | 生产必须 `false` |
| `LOG_LEVEL` | 结构化日志级别 | 手写 | 生产 `info` |

规则：

- `.env` 只存在于服务器，权限 `600`，**永不入 Git**；仓库只有 `.env.example`。
- 轮换步骤：新值写入 `.env` → `docker compose up -d --no-deps api`（worker 在 P1 加入）→ 验证 → 在提供方使旧值失效。
- 任何密钥出现在聊天/工单/截图中，视为已泄露，走轮换。

---

## 2.1 本地 P0 部署

```bash
# 1. 配置（QA_KB_ID / DEMO_UNION_ID 用 .env.example 的 demo 值即可）
cp .env.example .env

# 2. 一条命令起依赖 + 迁移 + demo 种子 + api
docker compose -f deploy/compose.yml up -d --build

# 3. 冒烟：注入一条飞书文本事件，走真实检索/模型/DB，断言带引用并落库
pnpm smoke

# 4. 批量导入（CLI 调本地 API，worker 异步解析/分块/嵌入）
# seed 日志会打印 demo 的 acl_group；不带 --acl-group 时 T-036 起继承 KB 默认 ACL
export DEMO_ACL_GROUP=<seed 输出的 acl_group UUID>
pnpm kb:upload --kb "$QA_KB_ID" --dir ./docs --acl-group "$DEMO_ACL_GROUP"
# 单文件：pnpm kb:upload --kb "$QA_KB_ID" --file ./制度.pdf --acl-group "$DEMO_ACL_GROUP"

# 5. 日志
docker compose -f deploy/compose.yml logs -f api
docker compose -f deploy/compose.yml logs -f worker
docker compose -f deploy/compose.yml logs seed

# 6. 停止（-v 会清空本地数据卷）
docker compose -f deploy/compose.yml down
```

说明：

- 容器内通过 `http://host.docker.internal:8100/v1` 访问本机模型网关；网关不在本机时用 `MODEL_BASE_URL_DOCKER` 覆盖。
- `seed` 只在 demo 库里写一篇《员工手册（演示）》并生成 embedding；`api` 等 `seed` 成功后才启动。
- `pnpm smoke` 使用 `FEISHU_ENABLED=false` 的进程内 Nest 上下文和录制 messenger，不向真实飞书发消息；真实飞书联调把 `.env` 的 `FEISHU_ENABLED=true`、`DEMO_UNION_ID` 改成发送者 union_id。
- 改 `DEMO_UNION_ID` 后重新跑 seed（API 每次从数据库查员工，不需要重启）：
  `docker compose -f deploy/compose.yml run --rm seed`
- 改 `QA_KB_ID` 后先重新 seed 建新 demo KB，再重建 api：
  `docker compose -f deploy/compose.yml run --rm seed && docker compose -f deploy/compose.yml up -d --force-recreate api`
- 改 `FEISHU_ENABLED` 后重建 api（配置在启动时加载）：
  `docker compose -f deploy/compose.yml up -d --force-recreate api`
- P0 的 `QA_KB_ID` 必须指向全员 demo 库；ACL/密级过滤在 P3 落地前不得指向真实业务库。
- 入库由 `worker` 服务消费 BullMQ：状态按 pending → parsing → chunking → embedding → completed/failed 变化，`GET /documents/:id` 可查进度与 error_code。
- T-020 之前导入的文档没有 `content_md5`，不参与去重；重新导入或单独回填后才生效。
- 上传 HTTP 契约：`POST /documents` 使用 `application/octet-stream`，带 `x-union-id` / `x-kb-id` / `x-file-name`（URL 编码）/ `x-file-type` / `x-classification` 头，返回 `{documentId, taskId}`；`GET /documents/:id` 返回 `{status, progress, errorCode, errorMessage}`。错误统一 `{error:{code,message,requestId}}`；重复上传额外带 `document_id`。
- P3 起上传/状态接口要求 `x-union-id` 指向 active 员工；未知/离职返回 401/403。KB 管理权限校验在 T-036 接入。
- `failed` 文档不会自动重试到成功：同 MD5 再传会返回 409，需先删除该文档或由管理员重新入队。

### 2.2 网页 SSE（本地/内网开发通道）

```bash
# 发起：x-union-id 是本地/内网开发身份；sessionId 由客户端生成并持久化
curl -N -X POST http://localhost:3000/qa/stream \
  -H 'content-type: application/json' -H 'x-union-id: demo-union-001' \
  -d '{"question":"年假有几天？","sessionId":"session-001"}'

# 断线重放：必须是同一员工；Last-Event-ID 用最后收到的事件 id
curl -N http://localhost:3000/qa/stream/<messageId> \
  -H 'x-union-id: demo-union-001' -H 'Last-Event-ID: 3'
```

- 事件顺序：`references` → `answer`（增量）→ `complete`；失败为 `error`。响应头 `x-message-id` 用于重放。
- 事件写 Redis list（`qa:events:<messageId>`），TTL 30 分钟；客户端刷新后用 `Last-Event-ID` 重放，不重复生成。
- Web 会话落库 `conversations.channel='web'`（迁移 `20261210140000_conversation_web_channel.sql`）。
- `messageId` 不是 bearer：重放会校验 stream owner（Redis `qa:streams:<id>:owner`），换人重放返回 403；离职员工由鉴权层直接拒绝。
- `x-union-id` 仍是开发通道身份，服务端会校验 active 员工并展开组织/ACL；飞书长连接是 v1 唯一真实身份来源，不要暴露公网。

### 2.2.1 权限与拒绝（T-035）

- 每次问答先解析 `x-union-id`/飞书 union_id → active 员工 → 组集合与用户密级；未知或离职不进入检索。
- 向量/BM25/混合召回都带 `acl_group_ids && $groups` 与 `classification <= $clearance`，过滤在 SQL 内完成；上下文父块读取也带同一 scope。
- 过滤后为空时，会做一次**仅标题**的无 ACL 探测，用于把拒绝说清楚（"该内容属于《X》，你暂无权限查看"）；探测结果不进入生成、不返回正文。
- 飞书通道返回权限话术；HTTP SSE/上传接口由 `EmployeeAuthGuard` 返回 401/403。拒绝审计在 T-038 接入。

### 2.2.2 KB 级 ACL 与发布密级（T-036）

管理员来源（ACL 组）：

| 组 | 能力 |
|---|---|
| `平台管理员` | 管理所有 KB、上传/改文档 |
| `知识管理员` | 管理自己**直属部门（含子树）**名下的 KB；不含祖先部门 |

```bash
# 创建 KB（平台管理员，或 ownerDeptId 在知识管理员直属部门子树内）
curl -X POST http://localhost:3000/admin/kbs \
  -H 'content-type: application/json' -H 'x-union-id: <union>' \
  -d '{"name":"研发库","ownerDeptId":"<dept-uuid>","defaultPermission":"read","classification":1,"aclGroupIds":[]}'

# 更新 / 查看 / 按部门列出
curl -X PATCH http://localhost:3000/admin/kbs/<kb> -H 'content-type: application/json' -H 'x-union-id: <union>' \
  -d '{"classification":2,"aclGroupIds":["<group-uuid>"]}'
curl http://localhost:3000/admin/kbs/<kb> -H 'x-union-id: <union>'
curl 'http://localhost:3000/admin/kbs?ownerDeptId=<dept-uuid>' -H 'x-union-id: <union>'
```

规则：

- 库的有效 ACL = `dept_subtree(owner_dept)` ∪ `knowledge_bases.acl_group_ids`；响应里的 `effectiveAclGroupIds` 就是它。
- 上传未带 `x-acl-group-ids` 时，文档/分块/embedding 继承有效 ACL；带了则必须都是已存在的 ACL 组（否则 400 `INVALID_ACL_GROUP`）。
- 发布密级校验：文档 `x-classification` 不得高于 KB `classification`，否则 422 `CLASSIFICATION_EXCEEDS_KB`。
- 上传/状态接口现在要求「平台管理员或该库所属部门的知识管理员」；普通员工 403 `FORBIDDEN`。
- KB 的 owner 部门没有 `dept_subtree` 组时返回 422 `KB_ACL_NOT_CONFIGURED`，先跑组织同步（§2.3）。

### 2.2.3 权限预览（T-037）

```bash
# 平台管理员，或该文档所属库 owner 部门的知识管理员
curl 'http://localhost:3000/admin/permissions/preview?unionId=<union>&documentId=<doc-uuid>' \
  -H 'x-union-id: <admin-union>'
```

- 返回 `actor`（是否找到、状态）、`document`（密级/ACL）、`allowed`、`reasons`（`ACL_GROUP_MISMATCH` / `CLASSIFICATION_TOO_LOW` / `EMPLOYEE_INACTIVE` / `EMPLOYEE_NOT_FOUND`）、`clearance`、`groups`、`departments`。
- 判定复用 `AclService.canReadDocument`，与检索/问答完全一致；只做解释，不修改任何数据。
- 非管理员或跨部门预览返回 403；未知文档 404。
- 预览访问的审计在 T-038 接入。

### 2.2.4 审计日志（T-038）

```bash
# 仅平台管理员
curl 'http://localhost:3000/admin/audit-logs?actorId=<employee>&result=denied&limit=50' \
  -H 'x-union-id: <platform-admin-union>'
# 资源维度 + 时间窗 + 分页
curl 'http://localhost:3000/admin/audit-logs?resourceType=document&resourceId=<doc>&from=2026-12-01T00:00:00Z&cursor=<nextCursor>' \
  -H 'x-union-id: <platform-admin-union>'
```

- 记录：`auth.login`（登录成功）、`auth.login_failed`（登录拒绝）、`auth.logout`、`auth.csrf`（CSRF 拒绝）、`qa.answer`（权限拒绝/越权探测/跨员工重放拒绝）、`document.upload`（成功/策略拒绝）、`document.status`（状态接口 403）、`document.acl.update`（文档级 ACL 变更/拒绝）、`document.acl.read`（读取被拒）、`kb.create`/`kb.update`、`admin.denied`（管理 API 403）、`audit.read`（非平台管理员查审计被拒）、`permission.preview`。
- 字段：actor、action、resource_type/id、result（allowed/denied）、reason、ip、created_at；拒绝必带 reason。
- 查询过滤：`actorId` / `action` / `resourceType` / `resourceId` / `result` / `from` / `to` / `limit`（1–100）/ `cursor`；按时间倒序，keyset 分页。
- 审计写入 best-effort：审计库故障不会阻断问答/管理请求，但会打 error 日志；上线前需接告警（P4）。
- 保留 365 天（SPEC §6），清理任务在 P4 接入。

### 2.2.5 文档级 ACL 例外（T-045）

```bash
# 查看单篇文档当前 ACL（含 KB 默认有效 ACL 供对照）
curl http://localhost:3000/admin/documents/<doc-uuid>/acl -H 'x-union-id: <admin-union>'

# 覆盖单篇文档的可见组
curl -X PATCH http://localhost:3000/admin/documents/<doc-uuid>/acl \
  -H 'content-type: application/json' -H 'x-union-id: <admin-union>' \
  -d '{"aclGroupIds":["<group-uuid>","<group-uuid>"]}'
```

- 权限：平台管理员，或该文档所属库 owner 部门的知识管理员；其他员工 403 `FORBIDDEN`，未知文档 404。
- 校验：`aclGroupIds` 必须是非空 UUID 数组且组已存在；空数组 400 `ACL_EMPTY`，未知组 400 `GROUP_NOT_FOUND`，格式错误 400 `INVALID_INPUT`。
- 写入在同一事务内同步 `documents`、`chunks`、`embeddings` 的 `acl_group_ids`；请求返回后向量/BM25/混合/父块检索立即按新组过滤，不需要重新解析或重新 embedding。
- 审计：`document.acl.update`（allowed/denied）、`document.acl.read`（denied）；指标 `kb_acl_changes_total{result="updated|denied"}`；日志 `event=document_acl_updated`。
- 生效时限：ACL 变更同步提交，检索在请求返回后立即变化（5 分钟 SLO 的实际值是秒级）；不需要重新解析或重新 embedding。
- 一致性修复：ingest 成功/失败都会按当前文档 ACL 重算 `chunks`/`embeddings` 副本。历史漂移或人工改库后用命令修复：

```bash
pnpm acl:reindex -- --document <doc-uuid>   # 单篇
pnpm acl:reindex -- --kb <kb-uuid>          # 整个库
```

  输出 `documents/chunks/embeddings` 处理行数；指标 `kb_acl_reindex_total{trigger="ingest|ingest_failed|command",result}`，日志 `event=document_acl_reindexed`（整库为 `knowledge_base_acl_reindexed`）。
- 文档 `classification` 不通过该接口修改；需要调整密级时按新需求走 SPEC 变更。
- 权限矩阵回归：`pnpm test:kb` 运行 `test/acl-matrix.kb-spec.ts`（4 角色 × 4 文档 × 3 密级 = 48 格，逐格校验判定函数 + 向量/BM25/父块路径）；改动权限逻辑必须保持 0 失败。

### 2.2.6 混合权限库试点审计（T-048）

```bash
pnpm acl:pilot:audit -- --kb <kb-uuid> [--query 制度] [--union-id <union> ...] \
  [--details] [--skip-vector] [--no-deep] [--limit 500] [--out <file>]
```

- 只读：逐员工逐文档跑 `canReadDocument` + 父块 `findDocumentChunks`，再跑向量/BM25/混合检索；任何返回文档越权记为 leak，`leaks` 或 `errors` 非 0 时退出码 1。
- `--details` 需配合 `--union-id`，把员工可见文档（只含 employeeId/标题，不输出 union_id/姓名）打印到 stdout 并写入 `--out`；`--skip-vector` 跳过模型调用，适合每日快检。
- `--limit` 是员工上限（默认 500）；active 员工超过上限时报告 `truncated=true` 并以退出码 1 结束，必须先调大或按 `--union-id` 分批审计（`--limit` 只设上限，不提供分页/offset），不能把截断结果当 0 泄漏。
- 检索返回不在该 KB 内的文档按 `unknown_result_document` 记 error 并退出 1（fail-closed），不会静默跳过鉴权。
- 试点配置与 7 天观察记录：`docs/pilots/p5-mixed-acl-pilot.md`；日检 JSON 存 `docs/pilots/runs/`。

### 2.3 组织同步（T-034）

- 数据源：`src/modules/org/mock/fixtures/org-fixture.json`（14 个部门 / 3 层、40 人、1 离职、2 项目组 + HRBP）。用 `HR_MOCK_FIXTURE_PATH` 指向自定义 JSON 可在不改镜像的情况下演练调岗/离职。
- worker 启动时先做一次对账；之后每 `ORG_SYNC_INTERVAL_MS`（默认 60s）跑增量，每 `ORG_FULL_SYNC_INTERVAL_MS`（默认 300s）跑全量对账。`ORG_SYNC_ENABLED=false` 关闭。
- 同步只管理 `source=hr-mock` 的部门/员工；demo/eval 员工（`source=demo` / `eval`）不会被置离职。
- 手工触发一步：

```bash
pnpm org:sync -- --incremental   # 默认；无 cursor 时自动全量
pnpm org:sync -- --full
pnpm org:sync -- --reconcile     # 输出 drift；有 drift 自动全量修复
```

UC-4 演练（调岗 ≤5 分钟生效）：

1. 改 fixture：把某员工的 `departments` 从 A 改为 B，并在 `changes` 追加一条 `revision` 更高的记录（`employees` 带该员工，`departments: []`）。
2. 等 worker 下一个增量周期（≤60s），或手工跑 `pnpm org:sync -- --incremental`。
3. 查库：`select e.union_id, d.path from employee_departments ed join employees e on e.id=ed.employee_id join departments d on d.id=ed.dept_id where e.union_id='...'` → 已是 B。

UC-5 演练（离职）：

1. 把员工从 fixture 的 `employees` 移除（或在 `changes` 里放进 `removedEmployeeUnionIds`）。
2. 同步后该员工 `employees.status='left'`、`employee_departments` 清空、`acl_group_members` 中该员工的手工组行被删除。

注意：

- 增量只处理员工变更；部门树或手工组成员变化会升级为全量同步（日志含 `escalated to full`）。
- cursor 存 Redis（`org:sync:cursor`）；Redis 丢失只会导致下一次全量，不会造成越权。
- 对账会保留历史离职员工的 user 组与 `status=left` 行用于审计；只有“快照里没有但仍 active”的员工会被判为 drift。
- 从 HR 移除的部门也会保留（库可能仍以它为 owner，删除会级联破坏 KB/ACL）；对账只把“应有但缺失”的部门判为 drift。

### 2.4 结构化日志与错误追踪（T-039）

- 所有进程输出单行 JSON（pino），基础字段：`level`、`time`、`msg`、`service`、`env`；关键请求/业务日志另带 `event`。请求登录/完成日志带 `requestId`、`entryPoint`、`method`、`path`、`status`、`durationMs`、`aborted`。
- `requestId` 来源：HTTP 接受合法的 `x-request-id`（8~128 位 `[A-Za-z0-9._:-]`），否则生成 UUID，并回写响应头；飞书用 `event_id`；入库任务随 BullMQ job 数据传给 worker。一次请求/事件全链路用同一 id。
- 查询一次请求：`docker compose -f deploy/compose.yml logs api | grep '<request-id>'`；worker 同理。错误响应体带 `error.requestId`。
- 不记录 query string、请求头、请求体、问题/答案全文。`LOG_FULL_CONTENT=false` 时只记 `contentLength` + `contentHash`，生产禁止开启。
- Sentry：`SENTRY_DSN` 为空时完全关闭；开启后只上报异常 + tag（`request_id` / `entry_point` / `status`），`beforeSend` 删除 request/user/breadcrumbs，SDK 关闭 header/cookie/body/query/genAI 采集。`APP_RELEASE` 建议填镜像 tag。
- 健康检查：`curl -i http://localhost:3000/health` 可看到 `x-request-id` 响应头。

### 2.5 指标与看板（T-040）

- API：`curl -s http://localhost:3000/metrics`；worker：`curl -s http://localhost:9464/metrics`（compose 内 `worker:9464`）。
- 黄金信号：`kb_http_requests_total`（流量/错误，按 `status_class`）、`kb_http_request_duration_seconds`（P50/P95/P99）、`kb_http_requests_in_flight` 与 `kb_nodejs_eventloop_lag_seconds`（饱和）。
- 业务指标：`kb_qa_retrieval_total{result}`（检索命中率）、`kb_qa_answers_total{outcome}`（无答案/权限拒绝/非检索/离职分布）、`kb_qa_first_token_seconds`（首字延迟）、`kb_qa_stage_duration_seconds{stage}`（search/rerank/context/generation 分段耗时）、`kb_ingest_documents_total{status}`（入库结果）。
- 本地看板：`docker compose -f deploy/compose.yml --profile obs up -d`；Prometheus http://127.0.0.1:9090，Grafana http://127.0.0.1:3001（本地匿名 Admin；生产按 §2 密钥规则关闭匿名）。看板 “企业知识助手 / KB Platform” 预置 4 黄金信号 + 业务指标。
- 暴露面：`/metrics` 无鉴权，compose 只绑定 `127.0.0.1`，仅限本机/内网；生产不要把 3000/9464 暴露公网。Grafana 匿名仅本地便利，生产设 `GRAFANA_ANONYMOUS_ENABLED=false` 并设置管理员密码。

### 2.6 超时/重试/限流/熔断（T-041）

- 模型调用：每次请求有超时（`CHAT_TIMEOUT_MS=60s` / `EMBEDDING_TIMEOUT_MS=30s` / `RERANK_TIMEOUT_MS=15s`）；429/408/5xx/网络错误/超时按指数退避 + 抖动重试（`MODEL_MAX_ATTEMPTS=3`、`MODEL_RETRY_BASE_MS=300`），每次退避（含 `Retry-After`）都被 `MODEL_RETRY_MAX_MS=2000` 硬上限截断；400/401/403 等不重试。重排只在该上限内由 RerankService 重试一次，不叠加客户端重试。
- 熔断：chat/embedding/rerank 各自独立，连续 `MODEL_CIRCUIT_FAILURE_THRESHOLD=5` 次最终失败后打开，从**失败发生时刻**起冷却 `MODEL_CIRCUIT_COOLDOWN_MS=30s`，冷却后放一个探针；打开期间重排直接回退 RRF 顺序，不拖满用户延迟。并发下旧请求的成功不会提前关闭已打开的熔断。
- 并发闸门：每个端点最多 `MODEL_MAX_CONCURRENCY=8` 个在途调用，超出排队；排队超过 `MODEL_QUEUE_TIMEOUT_MS=30s` 快速失败（该失败不计入熔断，因为不是上游故障）。观察 `kb_model_in_flight`、`kb_model_queue_wait_seconds`、`kb_model_failures_total{endpoint,status}`。
- 入口限流：按 `x-union-id` 的 SHA-256 键（无身份按对端 IP）做令牌桶，默认 60 次/分钟、突发 10，全局 600 次/分钟；超限返回 429 `{error:{code:"RATE_LIMITED",...}}` + `Retry-After`（秒）。`/health`、`/metrics` 以及 `GET/HEAD /`、`GET/HEAD /ui/*`（SPA 壳与静态资源）不限流；其余路径按身份/IP。限流状态在进程内存储，多副本部署需改为 Redis。
- 观察：`kb_model_requests_total{endpoint,result}`（result=success/error/circuit_open）、`kb_model_retries_total{endpoint}`、`kb_model_request_duration_seconds{endpoint}`、`kb_rate_limited_total{scope}`。
- 关闭限流：`RATE_LIMIT_ENABLED=false`（仅本地/压测临时使用，生产保持开启）。
- 标签只允许路由模板、状态类、固定枚举；不要加 `unionId`、`requestId`、原始 URL。

### 2.7 压测（T-043）

```bash
# 仅本地 compose；容量测试时先临时关限流（会写进 compose 环境）
RATE_LIMIT_ENABLED=false DB_POOL_MAX=20 docker compose -f deploy/compose.yml up -d api worker

# 50 并发 SSE（k6 镜像，脚本只读挂载）
docker run --rm --network kb-platform-local -v "$PWD/scripts/loadtest:/scripts:ro" -v /tmp/kbtest:/out \
  -e BASE_URL=http://api:3000 -e UNION_ID="<本地 demo union>" -e VUS=50 -e DURATION=60s \
  -e ID_PREFIX=k6-post grafana/k6:1.3.0 run --summary-export=/out/k6.json /scripts/qa-stream.js

# 从 API 日志按 request id 汇总首字/分段耗时（T-039 的 qa_answer_completed）
docker compose -f deploy/compose.yml logs --no-color --since 10m api > /tmp/kbtest/api.log
pnpm loadtest:summary --file /tmp/kbtest/api.log --prefix k6-post
```

- 首字与完整回答的 P50/P95/P99 以服务端 `qa_answer_completed` 为准（k6 只能测完整 SSE）；错误率以 k6 `qa_errors` 与日志 `qa_stream_failed` + `http_request_failed` 交叉核对。
- 容量测试关闭限流只为测管线能力；生产默认 60 次/分钟/身份、突发 10、全局 600。
- 压测后把 `DB_POOL_MAX`/`RATE_LIMIT_ENABLED` 恢复默认值并重建 api。
- 2026-12-11 实测：本机网关渠道 `max_concurrency=0`（不限制），50 并发时上游 chat 挂起 7–13 分钟；应用侧检索/DB 正常。目标容量评估见 `docs/evals/runs/2026-12-11-p4-t043-loadtest.md`。
- 注意：`MODEL_MAX_CONCURRENCY` 限制的是“建连/非流式调用”的并发；chat 流式响应在返回响应头后即释放槽位，当前不限制同时在流的 chat 数量（已知限制，见阶段报告）。

### 2.8 数据保留清理（T-044）

- 规则：审计日志保留 `AUDIT_RETENTION_DAYS=365`；消息保留 `MESSAGE_RETENTION_DAYS=180`（SPEC §6），按消息自身 `created_at` 清理，活跃会话保留近期消息；清理后删除没有消息的旧会话。
- **默认关闭**（`RETENTION_CLEANUP_ENABLED=false`）。先看 dry-run：

```bash
pnpm retention:cleanup            # 只统计 eligible，不删除
pnpm retention:cleanup --apply    # 按 RETENTION_BATCH_SIZE 分批删除
```

- 开启 worker 定时任务：`RETENTION_CLEANUP_ENABLED=true`，启动即跑一次，之后每 `RETENTION_CLEANUP_INTERVAL_MS`（默认 24h）。
- 观察：`kb_retention_deleted_total{table}`（audit_logs/messages/conversations）；日志 `retention_cleanup_completed` / `retention_cleanup_failed`。
- 索引：`idx_audit_logs_created_at`、`idx_messages_created_at`（migration `20261211190000`）。
- 首次开启前必须先做备份（§6），并确认 dry-run 数量符合预期。

### 2.9 管理端前端（T-049）

- 构建：`pnpm web:build` → `web/dist`；`api` 同源托管在 `/ui/`，`/` 302 到 `/ui/`。没有 `web/dist` 时 API 仍在“仅后端”模式，接口不受影响。
- 开发：`pnpm web:dev` 启动 Vite（5173），`/admin`、`/auth`、`/documents`、`/qa`、`/health` 代理到 `127.0.0.1:3000`；访问 http://localhost:5173/ui/ 。
- 校验：`pnpm web:lint`、`pnpm web:typecheck`、`pnpm web:test`；`pnpm verify` 会一并执行。
- Docker：镜像构建阶段同时产出 `web/dist`，运行时由 `api` 容器托管；验证 `curl -I http://localhost:3000/ui/` 为 200，`/ui/kbs` 深链返回 `index.html`。
- 路由约定：SPA 只占 `/ui/*`；`/` 302 到 `/ui/`，SPA 再进入 `/ui/chat`；`/admin`、`/auth`、`/documents`、`/health`、`/metrics` 仍是后端 API。

### 2.10 管理端认证（T-050）

- 会话：Redis `auth:session:<id>`，TTL `SESSION_TTL_SECONDS`（默认 8h，滑动续期）；Cookie `SESSION_COOKIE_NAME`（默认 `kb_session`），`HttpOnly + SameSite=Lax`，生产 `Secure`；登录成功轮换 session id，登出删除服务端会话。
- 开发登录（仅 `AUTH_DEV_MODE=true && NODE_ENV != production`）：

```bash
curl -i -X POST http://localhost:3000/auth/dev-login   -H 'content-type: application/json' -d '{"unionId":"<union>"}'
curl http://localhost:3000/auth/me -H 'cookie: kb_session=<id>'
curl -X POST http://localhost:3000/auth/logout -H 'cookie: kb_session=<id>'   -H 'x-csrf-token: <csrf-from-me>'
```

- CSRF：会话写请求（POST/PUT/PATCH/DELETE）必须带 `x-csrf-token`（`/auth/me` 返回）；缺失/不匹配 403 `CSRF_INVALID`。dev header 通道没有会话，不适用 CSRF。
- **生产只接受会话 Cookie**；`x-union-id` 仅在 dev 模式生效。生产启动时若 `AUTH_DEV_MODE=true` 直接失败；compose 默认注入 `AUTH_DEV_MODE=false`。
- 本地 compose 是 `NODE_ENV=production` 且 HTTP，`Secure` Cookie 不会被浏览器保存；本地管理端开发用 `pnpm dev` + `pnpm web:dev`，或临时 `SESSION_COOKIE_SECURE=false`。正式环境由 §2.11 的 HTTPS 入口承载。
- 限流：有会话时同时检查 session id 哈希与对端 IP 双桶（防止换随机 Cookie 绕过）；dev header 按身份；生产无会话按 IP。经反向代理时由 `TRUST_PROXY` 决定是否采信 `X-Forwarded-For`（§2.11）；未配置时读 socket IP。
- 审计：`auth.login`（成功）/ `auth.login_failed`（拒绝）/ `auth.logout` / `auth.csrf`；不再每个请求重复写成功登录。
- 会话过期：任意 API 返回 401 `UNAUTHENTICATED` 时，前端清理本地用户并跳 `/ui/login?redirect=<path>&expired=1`，登录页显示“登录已过期”；不再展示英文原始错误。

管理端登录与路由（T-053）：

- `/ui/login`：生产显示「使用飞书登录」；开发构建（Vite `DEV` 或 `VITE_AUTH_DEV_MODE=true`）额外显示 union id 开发登录。
- 路由守卫：未登录跳 `/ui/login?redirect=<path>`；无管理角色默认进入 `/ui/chat`，访问管理路由显示 `/ui/forbidden`；未知路径显示 404。
- `redirect` 仅 dev 登录回跳；飞书 OAuth 回调固定回 `/ui/`（生产深链回跳列入后续）。
- 左侧栏底部「退出登录」调用 `POST /auth/logout`（带 `x-csrf-token`），成功后回登录页。
- 页面内的写请求使用 `/auth/me` 下发的 CSRF token（`x-csrf-token`），Cookie 由浏览器自动携带。

权限预览与审计页（T-056）：

- `/ui/preview`：输入员工 union id + 文档 UUID，展示 allowed、拒绝原因、用户密级/组/部门；平台管理员或对应库知识管理员可用。
- `/ui/audit`：仅平台管理员（路由 meta + 菜单）；按操作者 ID、资源 ID、动作、资源类型、结果、起止时间（ISO）过滤，keyset 分页；拒绝记录展示 reason。

文档页与上传（T-055）：

- `/ui/documents`：选择知识库后按状态/密级过滤，keyset 分页；有排队/解析/分块/向量化文档时每 3 秒刷新当前页。
- 上传：`POST /documents`，`content-type: application/octet-stream`，headers `x-kb-id` / `x-file-name`(URL 编码) / `x-file-type` / `x-classification` / 可选 `x-title`、`x-acl-group-ids`(JSON) 和会话 CSRF `x-csrf-token`。
- 文档 ACL：`GET/PATCH /admin/documents/:id/acl`；PATCH 带 CSRF，空数组被后端拒绝。
- 页面只展示文档元数据，不展示正文。

管理端参考数据 API（T-052）：

```bash
# 部门树（平台管理员全部；知识管理员直属部门子树）
curl http://localhost:3000/admin/departments -H 'cookie: kb_session=<id>'
# ACL 组选择器
curl 'http://localhost:3000/admin/acl-groups?type=dept_subtree&q=HR&limit=200' -H 'cookie: kb_session=<id>'
# 所辖 KB / KB 内文档（keyset 分页）
curl 'http://localhost:3000/admin/kbs?scope=managed' -H 'cookie: kb_session=<id>'
curl 'http://localhost:3000/admin/kbs/<kb>/documents?status=completed&limit=20' -H 'cookie: kb_session=<id>'
```

- 仅平台管理员/知识管理员可用；普通员工 403。文档列表按 `created_at,id` 倒序 keyset 分页，`nextCursor` 传回 `cursor`。
- OpenAPI：`pnpm openapi:generate`（写 `docs/api/openapi.yaml`）、`pnpm openapi:check`（CI drift check）。

飞书 OAuth（T-051）：

1. 开发者后台 → 应用 → 添加「网页应用」能力 → 安全设置 → 重定向 URL 增加 `https://<内网域名>/auth/feishu/callback`；发版审核。
2. `.env` 设置 `FEISHU_OAUTH_REDIRECT_URI`（与后台完全一致）；`FEISHU_APP_ID/SECRET` 沿用机器人应用。
3. 浏览器访问 `GET /auth/feishu/start` → 飞书授权 → 回调 `GET /auth/feishu/callback`；成功后建会话并跳 `/ui/`。
4. state 存 Redis、一次性、5 分钟 TTL、与浏览器 cookie 绑定；过期/重放/不匹配一律拒绝并审计 `auth.login_failed`。
5. 只有 active 员工可登录；未知/离职不建会话。真实 OAuth 冒烟在 §2.11 执行。

### 2.11 内网 HTTPS 入口（T-058）

拓扑：`api` 仍是一个容器，Nest 同源托管 SPA+API；TLS 由入口终止。二选一：

- 复用既有内网反向代理/入口网关（推荐已有时）：转发到 `api:3000`，保留 `Host`，设置 `X-Forwarded-Proto` 与 `X-Forwarded-For`，并把 `TRUST_PROXY` 设为该代理的精确 IP/CIDR。
- 没有既有入口时用 compose 的 `web-entry`（Caddy 2.10）：默认 `127.0.0.1:8443`，**不绑公网**。`Caddyfile` 用 Caddy 内部 CA（本地/内网验证）；`Caddyfile.prod` 用部署方证书。

本地验证（HTTP 之上不验收；以下全程 HTTPS）：

```bash
# 1) 启动 API + Caddy；首次构建会同时产出 web/dist
docker compose -f deploy/compose.yml up -d --build api web-entry

# 2) 取出 Caddy 内部 CA 根证书（只用于本机信任，不提交）
docker compose -f deploy/compose.yml exec -T web-entry \
  cat /data/caddy/pki/authorities/local/root.crt > /tmp/kb-caddy-root.crt
curl --cacert /tmp/kb-caddy-root.crt https://localhost:8443/health

# 3) 浏览器访问 https://localhost:8443/ui/ 前，把 root.crt 导入本机/浏览器信任库
#    Caddyfile 对 localhost 不下发 HSTS，避免把本机其他 HTTP 开发端口锁到 HTTPS
```

HTTPS 冒烟（不接触真实飞书登录）：

```bash
docker compose -f deploy/compose.yml -f deploy/compose.web-entry-smoke.yml \
  up -d api web-entry
node scripts/web-entry-smoke.cjs --ca /tmp/kb-caddy-root.crt \
  --redirect-uri https://localhost:8443/auth/feishu/callback
# 覆盖：HTTPS /health、SPA、/ → /ui/、Secure+HttpOnly+SameSite 会话 Cookie、
#       /auth/me、缺 CSRF 403、登出吊销会话、OAuth start 的 state/redirect_uri、
#       OAuth 回调 state 不匹配拒绝
docker compose -f deploy/compose.yml up -d --no-deps api   # 恢复生产形态（dev 登录关闭）
```

> `compose.web-entry-smoke.yml` 仅本地使用：它把 API 设为 `NODE_ENV=development + AUTH_DEV_MODE=true` 以便调用 dev-login；生产启动会拒绝 dev 模式。

正式部署：

```bash
# .env（示例；值由部署方提供）
KB_WEB_HOST=kb.example.internal          # 与飞书后台重定向 URL 主机完全一致
WEB_ENTRY_BIND=192.168.1.10              # 内网地址；不要写 0.0.0.0/公网
WEB_ENTRY_PORT=443
KB_CADDYFILE=Caddyfile.prod
KB_TLS_DIR=/etc/kb-platform/tls          # fullchain.pem + privkey.pem
FEISHU_OAUTH_REDIRECT_URI=https://kb.example.internal/auth/feishu/callback
TRUST_PROXY=loopback,uniquelocal         # 或更精确的 Docker/反代网段
```

- 证书：`KB_TLS_DIR` 放 `fullchain.pem` 与 `privkey.pem`；不要提交证书/私钥。公司 CA 签发时，把根证书导入客户端信任库。
- 生产只接受会话 Cookie：`POST /auth/dev-login` 应 404；伪造 `x-union-id` 应 401。
- 验证：`curl -sI https://<host>/health` 为 200；`curl -si https://<host>/auth/dev-login -X POST ...` 为 404；`curl -si https://<host>/auth/feishu/start` 为 302 且 `Set-Cookie` 含 `Secure`。
- 真实 OAuth 冒烟（需人工在浏览器完成飞书登录）：
  1. 浏览器打开 `https://<host>/auth/feishu/start`，完成飞书授权；
  2. 回调后应落到 `/ui/`，`/auth/me` 返回 active 员工；Cookie 为 `HttpOnly + Secure + SameSite=Lax`；
  3. 审计出现一条 `auth.login`（allowed）；OAuth `code` 不写日志；
  4. 重放同一回调 URL 应被拒绝（state 一次性），审计 `auth.login_failed`。
- 反向代理已存在时可不启 `web-entry`；但必须把 `TRUST_PROXY` 指到代理地址，否则审计/限流看到的是代理 IP。`api` 的 3000 端口只应绑 loopback 或内网，不要直接暴露。
- 故障排查：502 看 `api` health；证书名不匹配检查 `KB_WEB_HOST`/证书 SAN；飞书回调报 `redirect_uri` 错误时核对 `.env` 与开发者后台是否逐字符一致；`OAUTH_STATE_INVALID` 检查浏览器是否带 `kb_oauth_state`、是否超过 5 分钟或已重放。

### 2.12 管理端 E2E 与安全头（T-057）

- 本地前置：Postgres/Redis/MinIO 已启动（compose）、已执行 `pnpm migrate`、首次安装浏览器 `pnpm exec playwright install chromium`。
- 运行：`pnpm test:ui`。它会构建 API 与 web（`VITE_AUTH_DEV_MODE=true`），由 `scripts/web-e2e-server.cjs` 写入确定性 fixture 并启动 3100 端口的测试 API，再跑 `test/ui/*.spec.ts`。
- Fixture：`test/fixtures/ui-e2e.json`（固定 UUID/union id），员工 `ui-e2e-admin` / `ui-e2e-kb-admin` / `ui-e2e-employee`；不调用模型，不改生产库结构。
- 覆盖：未登录跳转 `/ui/login?redirect=…`；键盘 Skip link + 表单登录；平台管理员/知识管理员/普通员工的路由与菜单；员工网页问答（mock SSE，答案 + 参考来源）；会话过期跳登录并提示；浏览器主流程（创建 KB → 拖拽上传（选择上传见单测） → 保存文档 ACL → 权限预览 → 审计过滤）；权限预览 allow/deny 原因；CSP/X-Frame-Options/nosniff、HttpOnly+SameSite+CSRF 403/200；320/768/1024/1440 四个宽度下问答/登录/知识库/文档/预览/审计页无横向滚动；对话框焦点进入、Tab 循环、Esc 返回触发按钮。
- CI：`ui` job（Postgres + Redis + MinIO + dbmate + Chromium + `pnpm test:ui`）；失败上传 `playwright-report/` 与 `test-results/`。
- 安全头：API 对所有响应设置 `Content-Security-Policy`（`default-src 'self'`、`frame-ancestors 'none'`、`form-action 'self'`、`style-src 'unsafe-inline'` 供 TDesign）、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`、`Permissions-Policy`。HSTS 只由 `web-entry` 对非 localhost 主机下发（§2.11）。
- 注意：`VITE_AUTH_DEV_MODE=true` 仅用于 E2E 构建；生产镜像不加该变量，`/auth/dev-login` 仍返回 404。

---

## 3. 发布

```bash
# 1. 确认版本
git rev-parse --short HEAD

# 2. 拉取镜像
docker compose -f deploy/compose.yml pull api

# 3. 迁移（见 §4）
docker compose -f deploy/compose.yml run --rm migrate

# 4. 发布（只重启应用，不动数据库；worker 在 P1 加入）
docker compose -f deploy/compose.yml up -d --no-deps api

# 5. 验证
curl -fsS http://localhost:3000/health
# 飞书发一条已知问题，确认有答案 + 引用

# 6. 观察 10 分钟
# 5xx 比例、P95 首字延迟、队列积压、模型错误率
```

发布纪律：

- 低峰发布；一次只发一个服务。
- 迁移与发布分开：迁移失败不发布，发布失败不回滚数据库。
- 每次发布记录：commit、迁移版本、eval 结果、发布人。

---

## 4. 数据库迁移

- 迁移文件在 `db/migrations/`，dbmate 纯 SQL；`halfvec` HNSW、BM25、扩展直接写 SQL。
- 依赖 dbmate 2.38.2：本地 `brew install dbmate`；CI 安装同版本二进制。
- 执行：`pnpm migrate`（dbmate up，带 migration lock）；查看：`pnpm migrate:status`。
- **不要用 `prisma migrate dev`**：Prisma schema 只用于 Client 生成，原生索引会被它当成 drift（ADR-008）。
- **staging 先跑**；生产只在一个 job 执行，禁止并发。
- 破坏性变更采用两步：先加列/双写 → 切读 → 下个版本再删旧列。
- 迁移脚本必须可重复执行（dbmate `schema_migrations` + `IF NOT EXISTS`）。
- Prisma Client 生成：安装时自动执行；手动 `pnpm prisma:generate`。

---

## 5. 回滚

```bash
# 用上一个镜像 tag 重启应用（worker 在 P1 加入）
docker compose -f deploy/compose.yml up -d --no-deps \
  api   # 需先把 compose 中的 tag 改为上一个版本
```

- 镜像回滚目标：**5 分钟内**完成。
- **数据库迁移不回滚**（forward-only）。必须回退时走 §6 备份恢复。
- 回滚后验证：`/health`、一条真实问答、一条权限用例（UC-2）。

---

## 6. 备份与恢复

| 对象 | 方式 | 频率 | 保留 |
|---|---|---|---|
| PostgreSQL | `pg_dump -Fc` | 每日 02:00 | 14 天 + 每月 1 份 3 个月 |
| MinIO | `mc mirror --overwrite` 到备份桶/异地 | 每日 | 30 天 |
| `.env` | 加密后存密码管理器 | 变更时 | 长期 |

恢复步骤：

```bash
# 备份（本地 compose；默认写 backups/，已 gitignore；文件权限 0600）
pnpm backup:db
# 输出 file / bytes / sha256；默认保留 14 天，只清理 kb-*.dump

# 恢复到新库（只接受 kb_restore_*，拒绝覆盖源库；有 .sha256 时先校验）
pnpm restore:db --dump backups/kb-<stamp>.dump --target kb_restore_<stamp> --recreate
# 流程：template0 建库 -> pg_restore --exit-on-error -> migrate:status -> 13 张表行数对比
# 任一表不一致或存在待执行迁移时以非 0 退出
```

> 每月归档请放在单独目录或命名为 `monthly-*`；`--retain-days` 只清理 `kb-*.dump`。
> 备份包含全部文档元数据与审计记录，等同机密数据：目录权限受限，禁止提交/外传。

手工兜底：

1. 新建空库：`createdb -T template0 <new_db>`（ParadeDB 的 template1 自带扩展/schema，直接用会与 dump 冲突）。
2. `pg_restore -d <new_db> --no-owner --no-privileges --exit-on-error <dump>`。
3. `DATABASE_URL=<target-db-url> pnpm migrate:status`，确认 `Pending: 0`（不要查源库）。
4. 校验**恢复库**行数（不是源库）：`knowledge_bases` / `documents` / `chunks` / `embeddings` / `conversations` / `messages` / `employees` / `audit_logs` 等。
5. 起一个临时 api 指向新库，跑冒烟 + `pnpm eval`。
6. 切流量；旧库保留 48 小时再删。演练库确认后可删：`docker compose -f deploy/compose.yml exec postgres dropdb -U postgres <new_db>`。

演练：每季度一次，记录耗时与差异。

---

## 7. 告警

| 告警 | 阈值 | 通知 | 第一步 |
|---|---|---|---|
| 健康检查失败 | 2 分钟 | 飞书 + 手机 | 看 `api` 日志与容器状态 |
| 5xx 比例 | > 2% 持续 5 分钟 | 飞书 | Sentry 看错误栈 |
| P95 首字延迟 | > 5s 持续 10 分钟 | 飞书 | 看检索耗时 / 模型 TTFB |
| DB 连接数 | > 80% `max_connections` | 飞书 | 看连接池与慢查询 |
| 磁盘使用 | > 85% | 飞书 | 清镜像/日志，扩容 |
| 队列积压 | > 1000 或最老任务 > 10 分钟 | 飞书 | 看 worker、模型配额 |
| 模型错误率 | > 5% 持续 5 分钟 | 飞书 | 看网关与上游 |
| 飞书长连接断开 | > 5 分钟 | 飞书 | 看重连日志、重启 channel |
| 备份失败 | 一次 | 飞书 | 手动重跑并记录 |

规则与通知：

- 规则文件：`deploy/observability/alerts.yml`（6 条：实例掉线、5xx、首字慢、模型熔断、无答案激增、入口限流），Prometheus 通过 `rule_files` 加载；`promtool check rules` 已验证。
- `--profile obs` 会启动 Alertmanager（`127.0.0.1:9093`）、飞书 relay（`127.0.0.1:9099`）与 Prometheus。Alertmanager 默认把告警发到 `http://alert-relay:9099/alert`，relay 再转成飞书机器人格式。
- 飞书群配置：
  1. 群设置 → 群机器人 → 添加机器人 → **自定义机器人**；
  2. 安全设置二选一：**签名校验**（把 secret 填 `FEISHU_ALERT_SIGN_SECRET`）或**自定义关键词**（默认 `KB告警`，可改 `FEISHU_ALERT_KEYWORD`）；
  3. 复制 webhook，填入服务器 `.env` 的 `FEISHU_ALERT_WEBHOOK`（不要提交/发送到聊天），然后 `docker compose --env-file .env -f deploy/compose.yml --profile obs up -d --force-recreate alert-relay alertmanager`。
- 验证：`docker compose ... exec -T alertmanager amtool alert add alertname=p4_test severity=page --annotation=summary="relay test"`，飞书群应收到一条文本。
- 没有配置 `FEISHU_ALERT_WEBHOOK` 时 relay 只记录日志、告警仍可在 Prometheus/Alertmanager 页面查看；生产上线前必须配置。
- 本机 Grafana 匿名 Admin 仅开发便利；生产设 `GRAFANA_ANONYMOUS_ENABLED=false` 并配置管理员密码。

---

## 8. 故障处理

### 8.1 数据库连不上

```bash
docker compose -f deploy/compose.yml ps postgres
docker compose -f deploy/compose.yml logs --tail=200 postgres
docker compose -f deploy/compose.yml exec postgres pg_isready
```

查：磁盘是否满、连接数是否打满、是否有长事务。单机无主从，恢复靠重启/备份。

### 8.2 刚发的版本有问题

1. 立即回滚镜像（§5）。
2. 若迁移已执行且不兼容 → 停止写入，走备份恢复（§6）。
3. 记录：版本、现象、影响面、回滚耗时。

### 8.3 模型/网关超时

1. 看网关健康与上游配额（429/5xx）；查 `kb_model_requests_total{result=~"error|circuit_open"}`、`kb_model_retries_total`。
2. 熔断打开时先等 `MODEL_CIRCUIT_COOLDOWN_MS`，不要重启进程（重启会清空熔断计数，可能放大故障）。
3. 降级：关重排、降 topK、切备用模型。
4. 对用户返回明确提示，不要静默空答案。入口 429 时检查 `kb_rate_limited_total`，确认是限流而非故障。

### 8.4 docreader 不可用

1. `docker compose ps docreader` / `logs`。
2. 重启 worker；仍失败则暂停消费（`docker compose -f deploy/compose.yml stop worker`），已入库文档保持可用。
3. 恢复后重跑失败任务。

### 8.5 飞书长连接断开

1. 看日志是否有 `ws client ready` 与重连记录。
2. 检查 App Secret 是否被轮换但未更新。
3. 重启 channel；仍不行则临时切 webhook + Tunnel（需公网）。

### 8.6 队列积压

1. 看 `ingest` 队列积压（P1 单队列；P2 再拆 parse/embed）。
2. 扩容 worker；检查模型并发配额。
3. 暂停低优先级任务（如重建索引），保在线问答。

### 8.7 磁盘满

1. `docker system df` / `du` 定位。
2. 清旧镜像、日志轮转；对象存储扩容。
3. **不要**直接删数据库文件。

### 8.8 疑似越权/数据泄露（P0）

1. 立即关闭入口（飞书应用停用或 `FEATURE_QA=false`）。
2. 保留现场：不要删日志、不要重启前先导出。
3. 查审计日志：谁、何时、访问了哪些资源。
4. 轮换密钥；通知负责人；按公司流程上报。
5. 事后：补越权用例进 eval，修权限判定，复盘。

---

## 9. 演练记录

| 日期 | 演练 | 结果 | 耗时 | 改进 |
|---|---|---|---|---|
| 2026-12-11 | 备份恢复（本地 compose） | 通过：13 张表行数一致，`Pending: 0`，`mismatches: 0` | 备份 6.8MB；恢复 845ms | 目标库从 `template0` 创建，避免 ParadeDB 模板自带扩展/schema 冲突 |
| 2026-12-11 | 备份恢复（索引迁移后复测） | 通过：13 张表一致，`Pending: 0`，`schema_migrations=6` | 备份 7.5MB；恢复 2068ms | 覆盖 T-044 新增索引迁移 |
| — | 镜像回滚 | 待首次 | — | — |
| — | 越权应急 | 待首次 | — | — |
