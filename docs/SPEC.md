# 项目规格（SPEC）— 企业知识助手 v0.1

> 状态：**draft，待 review**
> 日期：2026-12-07
> 决策来源：2026-12-05~07 需求对话；关键决策见 `docs/adr/`
> 待确认项集中在第 12 节，其余章节按已锁定决策撰写。

---

## 1. 背景与目标

### 1.1 一句话

给公司员工一个"在飞书里问制度、问流程、问规定"的助手：答案来自公司文档、带引用、按组织权限隔离。

### 1.2 要解决的问题

- 制度文档散落在飞书云文档、共享盘、各部门手里，员工找不到、找到的可能是旧版。
- HR/行政每天回答重复问题，成本高且口径不一致。
- 现有通用大模型不了解公司制度，直接问会编造。

### 1.3 目标（v1 验收口径）

| 目标 | 指标 |
|---|---|
| 答得准 | 50 题评测集 recall@3 ≥ 基线（基线取自现有 WeKnora 实例） |
| 可追溯 | 每条事实性回答至少 1 个引用；引用可点开原文 |
| 不越权 | 跨部门检索测试 0 泄漏；离职/调岗 5 分钟内生效 |
| 用得上 | 飞书内完成提问，无需登录网页 |

### 1.4 非目标（v1 明确不做）

- 不做自主 Agent（多步工具选择）、不做沙箱、不做代码执行。
- 不接考勤/薪酬/审批等业务数据（只读也不接）。
- 不做知识图谱、Wiki 自动生成、FAQ 库。
- 不做管理端 Web 界面（v1.1 由 P6 补，见 §3.8），不做小程序。
- 不做多租户/对外 SaaS，只服务本公司。

---

## 2. 用户与角色

| 角色 | 是谁 | 核心诉求 | 频率 | 入口 |
|---|---|---|---|---|
| 员工 | 全员（约 300~400 人） | 快速查到制度原文与口径 | 每天 1~5 次 | 飞书 |
| 知识管理员 | 各部门 1~2 人 | 维护本部门文档、处理无答案问题 | 每周 | Web 管理端（v1.1）+ API/脚本 |
| 平台管理员 | 1~2 人 | 组织同步、权限、模型、审计、备份 | 每周 | Web 管理端（v1.1）+ API/脚本 + 运维 |

> 角色与"部门"解耦：一个人可以是员工，同时是某部门的知识管理员。管理权限按部门授予，不按人全局授予。

---

## 3. 权限矩阵

### 3.1 主体（谁能访问）

主体不是"人"，是**组**：

| 主体类型 | 来源 | 示例 |
|---|---|---|
| `dept` | HR/飞书同步（mock） | 研发部、人力资源部 |
| `dept_subtree` | 由 dept 派生 | 研发部及其所有子部门 |
| `group` | 平台手工建 | HRBP 组、项目 A 组、管理层 |
| `user` | 同步 | 仅用于例外授权 |

用户的组集合 = 本人 + 主部门 + 兼岗部门 + 所有祖先部门 + 手工组。

### 3.2 资源与动作

| 资源 | 动作 | 判定依据 |
|---|---|---|
| 知识库 | read / write / manage | 库绑定的组 + 角色 |
| 文档 | read / write / manage | 文档 ACL（默认继承库）+ 密级 |
| 分块/索引 | read（仅内部） | 随文档；检索时下推 |
| 会话 | read / delete | 仅本人 |
| 审计日志 | read | 仅平台管理员 |
| 用户/组/同步 | manage | 仅平台管理员 |
| 模型/存储/系统配置 | manage | 仅平台管理员 |

### 3.3 判定规则

```
可读文档 = (用户组 ∩ 文档可见组 ≠ ∅) AND (用户密级 ≥ 文档密级)
可写文档 = 用户是文档所属库的 write 角色 或 平台管理员
```

密级三档：`public`(0) < `internal`(1) < `confidential`(2)。用户密级取所属组的最高值。

**为什么是两个条件（AND）而不是任一（OR）**：

- 部门回答"该不该给这个范围看"，密级回答"这个人有没有资格看这个敏感度"，两者独立。
- 只看部门 → 研发部任何人都能看研发部的机密文档。
- 只看密级 → 有"内部"密级的人能看全公司所有内部文档。

**例子**：文档《薪酬带宽》可见组 = [人力资源部]，密级 = 机密。

| 人 | 所属组 | 用户密级 | 结果 |
|---|---|---|---|
| 张三 | 人力资源部、HRBP 组 | 机密 | 能看 |
| 李四 | 人力资源部、培训组 | 内部 | 不能看（密级不足） |
| 王五 | 研发部 | 机密 | 不能看（组不匹配） |

### 3.4 角色 × 资源矩阵

| 资源 | 员工 | 知识管理员（所辖部门） | 平台管理员 |
|---|---|---|---|
| 知识库 | 读（按组） | 读写 | 管理 |
| 文档 | 读（按组 + 密级） | 读写 | 管理 |
| 文档 ACL 例外 | 无 | 可设（≤ 所辖库） | 可设 |
| 会话 | 自己的 | 无 | 审计读 |
| 审计日志 | 无 | 无 | 读 |
| 组织同步 | 无 | 无 | 管理 |
| 模型/存储配置 | 无 | 无 | 管理 |

### 3.5 派生内容的权限继承

摘要、FAQ、Wiki、图谱节点等派生内容，必须记录 `source_doc_ids`，可见性取来源文档的**交集**（最严格）。v1 不生成派生内容，但数据模型预留 `derived_from` 字段。

### 3.6 v1 实施范围

- **强制生效**：库级 ACL（库绑定部门 + 默认角色）+ **文档密级校验**（发布时拦截高于库默认密级的文档）。
- **建表但不启用**：文档级 `acl_groups` 例外配置（v1 默认等于所属库的可见组）、权限预览界面。
- **v1.1 必须启用文档级 ACL**（硬性里程碑 P5），在 P2 召回验收通过后立即排期；这不是可选项。
- v1 的文档 `classification` 是文档级字段且立即生效；`acl_groups` 在 v1 继承库，v1.1 允许逐篇覆盖。

**"只强制库级"不等于"不做文档级"**：数据模型、检索下推 SQL、权限判定逻辑在 v1 全部按文档级实现；v1 只是不开放"给单篇文档配例外"的管理入口。默认每篇文档的 ACL 等于所属库，所以后续开启文档级不需要改检索代码，只需要打开配置入口。

**前提**：v1 建库必须按权限边界切分（全员库 / HR 库 / 研发库），不要把不同权限的文档混进同一个库。若出现"必须混"的场景，则提前启用文档级。

**实现口径（P3 / T-036）**：KB 的有效 ACL = `dept_subtree(owner_dept)` ∪ `knowledge_bases.acl_group_ids`；新文档未指定 `acl_groups` 时继承它。发布时校验 `文档 classification ≤ 库 classification`。管理入口：`平台管理员` 组可管理全部 KB；`知识管理员` 组只能管理自己直属部门（含子树）名下的 KB（直属部门，不含仅作为祖先的部门）。

**文档级 ACL 例外（P5 / T-045）**：`GET/PATCH /admin/documents/:id/acl`，权限同 KB 管理（平台管理员，或该文档所属库 owner 部门的知识管理员）。`aclGroupIds` 必须非空且都是已存在的 ACL 组；空数组返回 400，避免把文档意外隐藏给所有人。写入文档 `acl_group_ids` 的同一事务内同步刷新 `chunks` 与 `embeddings` 的副本，检索（向量/BM25/混合/父块）在请求返回后立即按新组过滤，不需要重新解析或重新 embedding。

**ACL 索引一致性（P5 / T-046）**：文档是 ACL 的唯一事实来源，`chunks`/`embeddings` 只是检索用的副本。ingest 成功或失败后都会从当前 `documents` 行重新派生副本，覆盖 ACL 编辑与 ingest 并发时的竞态；`pnpm acl:reindex -- --document <uuid>` / `--kb <uuid>` 用于修复历史漂移，输出处理的 documents/chunks/embeddings 行数。指标 `kb_acl_reindex_total{trigger,result}`，日志 `event=document_acl_reindexed`（整库为 `knowledge_base_acl_reindexed`）。

**P5 验收状态（2026-12-12）**：文档级 ACL 已启用并验收。T-048 采用用户批准的提前验收口径：T-047 矩阵（48/48）+ Day-0 全量审计（46 人 × 104 文档，0 泄漏）；原 1 周观察改为上线后生产监控。

### 3.7 拒绝必须是可解释的

无权时不返回"未找到"，返回："该内容属于《薪酬管理制度》，你暂无权限。"并给出申请入口（v1 为固定文案 + 管理员联系方式）。

实现口径（P3 / T-035）：ACL 过滤后的召回为空，或模型判定"制度中没有规定"但存在未授权命中时，做一次无 ACL 的**元数据探测**（只取命中文档的 id/标题，带向量/BM25 阈值），用于生成上述话术；探测结果不返回正文、不进入模型上下文。未知/离职员工不进入检索，直接返回权限话术；HTTP 接口由鉴权守卫返回 401/403。

权限预览（P3 / T-037）：`GET /admin/permissions/preview?unionId=&documentId=` 返回同一判定结果与原因（组不匹配/密级不足/离职/未知员工），仅平台管理员或该库所属部门的知识管理员可调用。

审计（P3 / T-038）：鉴权成功/失败、问答拒绝、上传成功/拒绝、状态拒绝、KB 创建/更新、管理 API 403、权限预览都写 `audit_logs`（拒绝带 reason）；`GET /admin/audit-logs` 仅平台管理员可查，支持按人/动作/资源/结果/时间过滤与 keyset 分页。

### 3.8 v1.1 管理端 + v1.2 网页工作台（前端）

**范围**：v1.1 管理端（平台管理员、部门知识管理员）；v1.2 起所有 active 员工可使用网页问答（同一 QA/ACL/引用/SSE 管线），管理页仍只对管理员开放。飞书仍是员工主入口（ADR-006），网页工作台是第二入口（ADR-011）；用户 2026-12-13 明确要求网页问答与 WeKnora 式交互。

**页面与能力**

| 页面 | 能力 | 角色 |
|---|---|---|
| 登录 | 生产：飞书 OAuth；开发/内网：`x-union-id` 表单登录（仅非生产）；会话过期自动跳登录并提示 | 全部 |
| 问答（默认首页） | 流式回答、参考来源、示例问题、当前会话历史、停止/重试；输入 Enter 发送/Shift+Enter 换行 | 全部 active 员工 |
| 知识库 | 列表、创建、编辑（owner 部门、默认权限、密级、额外 ACL 组）、有效 ACL 展示 | 平台管理员；知识管理员限所辖部门子树 |
| 文档 | 按 KB 列表（分页/状态/密级）、上传（pdf/md/txt/docx）、状态与错误、文档 ACL 例外查看/修改 | 同上 |
| 权限预览 | 指定 unionId + 文档，展示 allowed / reasons / clearance / groups / departments | 同上 |
| 审计日志 | 按人/动作/资源/结果/时间过滤，keyset 分页 | 仅平台管理员 |
| 试点看板（可选） | T-048 审计结果只读展示 | 平台管理员；可延后 |

**认证（双模式）**

- 生产：飞书 OAuth。`GET /auth/feishu/start` 生成 `state` 并跳转 `https://accounts.feishu.cn/open-apis/authen/v1/authorize`；回调 `GET /auth/feishu/callback` 校验 `state`，用 code 调 `POST https://accounts.feishu.cn/oauth/v3/token`，再用 `user_access_token` 调 `GET https://open.feishu.cn/open-apis/authen/v1/user_info` 取 `union_id`；只有 active 员工可建立会话。
- **身份来源（硬性）**：生产**只接受会话 Cookie**。`x-union-id` 仅在 `AUTH_DEV_MODE=true && NODE_ENV != production` 时接受；其他情况一律 401。生产启动时若 `AUTH_DEV_MODE=true` 必须失败。必须有一条“非 dev 环境伪造 `x-union-id` → 401”的自动化测试。
- 开发/内网：dev 模式允许 `POST /auth/dev-login`（unionId）；登录成功同样建立服务端会话，后续请求不带 `x-union-id`。
- 会话：Redis 随机会话 id，TTL 8h 滑动；**登录成功轮换 session id**（防会话固定）；只存 `employeeId/unionId`，每个请求重新解析 `UserAccess`，不缓存 8h 权限；`POST /auth/logout` 删除服务端会话。Cookie `httpOnly + secure + sameSite=lax`；不把 token 放 localStorage/sessionStorage。
- CSRF：写请求要求 `x-csrf-token`（`/auth/me` 下发、服务端会话校验）；登出/踢出后 token 失效；OAuth 使用 `state`。
- OAuth `state`：服务端 Redis 一次性存储、TTL 5 分钟、与浏览器短时 cookie 绑定；回调不匹配/过期/重放一律拒绝。不启用 PKCE 的理由：服务端机密客户端使用 `client_secret` + 一次性 `state` + 精确 `redirect_uri` 已足够；PKCE 非必需，未来若改公共客户端再启用 S256。
- 限流：已登录请求按会话 id 哈希限流，未登录按 IP；生产不得以 `x-union-id` 作为限流身份。
- 审计：`auth.login`（成功）、`auth.login_failed`（拒绝）、`auth.logout`（登出）各一条；不再每个请求重复写成功审计。
- 授权：服务端复用 `AdminAccessService`/`EmployeeAuthGuard`；前端路由与菜单只是 UX，不作为安全边界。
- **HTTPS 拓扑**：应用仍是**一个 `api` 容器**（Nest 同源托管 SPA+API）；TLS 由 `web-entry` 终止（优先复用既有内网反向代理/入口网关；没有时用 compose 内 Caddy sidecar）。`web-entry` 默认只绑内网/loopback，**不上公网**（O6）；飞书后台登记的重定向 URL 用该内网 HTTPS 域名。`Secure` Cookie 与 OAuth 回调只在 HTTPS 下验证；没有可用 HTTPS 入口时 P6 不得验收。

**API 增补**（复用现有管理 API，只补前端必需）

- `GET /auth/me`（当前用户、角色、部门范围、CSRF token）
- `POST /auth/dev-login`（仅非生产）、`GET /auth/feishu/start`、`GET /auth/feishu/callback`、`POST /auth/logout`
- `GET /admin/departments`（部门树，按管理员范围裁剪）
- `GET /admin/acl-groups`（组 id/名称/类型/密级，供 ACL 选择）
- `GET /admin/kbs?scope=managed`（知识管理员按所辖部门子树返回 KB，供列表页使用）
- `GET /admin/kbs/:kbId/documents`（分页、状态/密级过滤）
- 其余复用：KB CRUD、`POST /documents`、`GET /documents/:id`、文档 ACL GET/PATCH、权限预览、审计查询。
- **OpenAPI**：T-052 增加无新依赖的 `scripts/openapi-v11.cjs`，声明式生成 v1.1 路径（`/auth/*`、部门树、ACL 组、KB 列表/文档列表），`pnpm openapi:generate` 幂等写入 `docs/api/openapi.yaml`；CI 增加“生成结果与提交文件一致”的 drift check；生成器保留现有 `/health` 等路径；文件头标注“生成、不手改”。

**生产接入前提（用户操作，实施前确认）**

1. 飞书开发者后台 → 应用 → 添加「网页应用」能力（可与现有机器人同一自建应用）。
2. 开发配置 → 安全设置 → 重定向 URL 增加 `https://<域名>/auth/feishu/callback`；本地可用 `http://localhost:3000/auth/feishu/callback`（以后台允许为准）。
3. 权限：`union_id` 无需额外 scope；本界面只用 `union_id` + 本地员工表，不申请手机号/邮箱权限。
4. 版本管理与发布 → 创建版本 → 申请发布 → 企业管理员审核。
5. `.env`：沿用 `FEISHU_APP_ID`/`FEISHU_APP_SECRET`，新增 `FEISHU_OAUTH_REDIRECT_URI`；生产 `AUTH_DEV_MODE=false`。密钥只放 `.env`，不写代码/日志。
6. 应用可用范围包含目标平台管理员/知识管理员。
7. HTTPS 入口：域名、证书与 443 终止方式确认（反向代理/入口网关或 T-058 的 Caddy）；回调地址必须是 https（本地 dev 模式除外）。

**非目标**：员工文档浏览/下载、对话历史列表/跨设备同步（v1.2 首版仅当前会话）、文档删除/替换、组织同步触发、模型/存储配置管理、移动端 App。

**验收口径**

- 平台管理员在浏览器完成：创建 KB → 上传文档 → 设文档 ACL → 权限预览 → 查审计。
- 知识管理员只能看到/操作所辖部门子树的 KB 与文档，审计页不可见且 API 403。
- 普通员工登录后默认进入问答；管理菜单/路由不可见，直接访问管理路由显示“无管理权限”，所有管理 API 403。
- Cookie 为 httpOnly/secure/sameSite=lax；无 localStorage token；CSRF 缺失的写请求 403。
- 非 dev 环境伪造 `x-union-id` 返回 401；生产只接受会话 Cookie。
- 真实飞书 OAuth 冒烟一次：真实 code → v3 token → user_info → union_id → Cookie 会话（测试管理员、已登记重定向）；state 过期/重放/不匹配均拒绝。
- HTTPS 下返回 `Set-Cookie: Secure`，OAuth 回调可达。
- 问答：SSE 逐 token、参考来源、停止/重试、错误态；会话过期自动跳登录并提示。
- 键盘可操作、320/768/1024/1440 响应式、空/加载/错误/权限状态齐全；Playwright 覆盖正反向，含问答与过期跳转。
- 每个新增 API 有正向 + 反向越权测试；UI 操作与管理 API 写同一份审计。

---

## 4. 核心用例与验收

### UC-1 员工在飞书提问

- 前置：员工已加入飞书团队；平台已同步其部门。
- 步骤：飞书单聊机器人 → 问"年假有几天" → 立即收到状态，随后收到带引用的最终回答（P0 飞书不做 token 级流式；T-030 网页 SSE 提供逐 token 流式）。
- 验收：首字 ≤ 3s（P95，网页 SSE）；飞书 P0 以状态消息即时反馈；回答含至少 1 条引用；引用可展开原文片段。

### UC-2 跨部门越权

- 前置：A 部门员工，B 部门文档未授权给 A。
- 步骤：问一个只能由 B 部门文档回答的问题。
- 验收：不返回 B 文档内容；给出"无权限"提示；审计记录一条拒绝。

### UC-3 管理员导入文档

- 步骤：`pnpm kb:upload --kb <id> --file ./制度.pdf` → 轮询状态 → completed。
- 验收：文档可在检索中命中；解析失败有明确错误码和原因。

### UC-4 组织变更生效

- 步骤：mock HR 把员工从 A 调到 B → 触发同步。
- 验收：≤5 分钟内，该员工 A 部门文档不可见、B 部门文档可见；会话不受影响。

### UC-5 离职

- 步骤：mock HR 标记离职 → 同步。
- 验收：≤5 分钟内飞书提问被拒绝；历史会话不可再访问。

### UC-6 检索质量基线

- 步骤：跑 `docs/evals` 的 50 题。
- 验收：recall@3 不低于 WeKnora 基线；无答案题的正确拒答率 ≥ 80%。

---

## 5. 非功能需求

| 维度 | 目标 | 测量 |
|---|---|---|
| 并发 | 50 并发提问 | 压测 |
| 首字延迟 | P95 < 3s（含检索 + 模型首 token） | 埋点 |
| 完整回答 | P95 < 20s | 埋点 |
| 入库吞吐 | 单 worker ≥ 100 文档/小时（10 页内） | 批量导入计时 |
| 可用性 | 工作时段 99% | 健康检查 |
| 检索延迟 | P95 < 300ms（50 万 chunk） | 慢查询日志 |
| 数据保留 | 消息 180 天（空会话随后清理），审计 365 天 | 定时任务 |
| 成本 | 每员工每月 < ¥20（模型） | 用量统计 |

> 数值为初稿建议值，第 12 节待确认。

---

## 6. 数据与合规

| 数据源 | 类型 | 更新方式 | 敏感级别 | 保留 |
|---|---|---|---|---|
| 公司制度/流程文档 | 文件 | 人工上传（v1）；连接器（v2） | 内部~机密 | 随文档 |
| 组织架构（mock） | 结构化 | 定时全量 + 手动增量 | 内部 | 实时 |
| 飞书身份 | 身份 | 登录时获取 | 内部 | 会话期 |
| 会话与消息 | 文本 | 实时 | 内部 | 消息 180 天（空会话清理） |
| 审计日志 | 结构化 | 实时 | 机密 | 365 天 |

原则：

- **不接业务数据**；个人数据不落库（v1 无个人数据查询）。
- 文档原文发送给模型前不做脱敏（v1），但**仅限已授权模型网关**；第 12 节待确认合规口径。
- 日志：**开发/调试阶段允许全文**，需显式设置 `LOG_FULL_CONTENT=true`；生产默认关闭，仅记录 `request_id` + hash + 长度 + 耗时。P4 上线检查必须验证为关闭。
- 对象存储桶私有，预签名 URL TTL ≤ 2h。

**三条底线的理由**：

| 底线 | 理由 |
|---|---|
| 不接业务数据 | 每个系统都要谈接口/权限/字段/异常（2~4 周/个）；业务数据要求实时准确，答错一次就是事故；v1 先用文档问答证明价值 |
| 个人数据不落库 | 平台不成为"全公司个人数据副本"；离职/调岗后副本难清理。v2 接数据时用用户身份实时查源系统，权限校验在源头完成 |
| 日志不记全文（生产） | 日志会流向终端/ELK/Sentry/Langfuse，是最容易泄漏的渠道。生产只记 `request_id` + hash + 长度；排查时凭 `request_id` 到受控审计库取 |

> **开发期例外**：`LOG_FULL_CONTENT=true` 时允许全文，仅限本地/测试环境；代码里默认 `false`，不得依赖部署时手工改。
>
> **注意**：Langfuse 默认记录 prompt/completion 全文。开发期可关闭 mask 便于调试；**上线前必须开启 `mask` 或关闭 input/output 记录**，否则这条底线会被 trace 工具破掉。P4 上线检查项。

---

## 7. 架构

### 7.1 组件

| 组件 | 职责 | 技术 | 部署 |
|---|---|---|---|
| `api` | REST + SSE、鉴权、权限、问答编排、SPA 同源托管 | NestJS 11 + TS strict | 单机 compose；一个容器 |
| `worker` | 入库、索引、同步、清理 | BullMQ（Redis） | 同机 |
| `docreader` | 文档解析 → Markdown | Python（上游镜像，黑盒） | 同机容器 |
| `postgres` | 业务数据 + 向量 + BM25 | PG 17 + ParadeDB（pgvector + pg_search） | 同机 |
| `redis` | 队列 + 事件流 | Redis 7 | 同机 |
| `minio` | 原始文件 | MinIO（S3 API） | 同机 |
| `model-gateway` | chat / embedding / rerank | 现有 ogllmapi（OpenAI 兼容） | 已有 |
| `feishu` | 入口 + 身份 | 自建应用「企业知识库助手」+ 长连接 | 外部 |
| `web-admin` | 管理界面 | **Vue 3 + TDesign**（v1.1） | 由 `api` 托管，经 `web-entry` HTTPS |
| `web-entry` | 内网 HTTPS 入口/TLS 终止（可选，无既有反代时） | Caddy 或既有反向代理 | 仅内网/loopback，不上公网 |

### 7.2 数据流

**入库**

```
上传 → MD5 去重 → MinIO → documents(status=pending)
  → BullMQ:parse → docreader.Read → Markdown
  → chunker（512/80；父子 4096/384）
  → 写 chunks（含 acl_groups / classification）
  → BullMQ:embed → 批量 embedding
  → 写 embeddings（halfvec + BM25 索引）
  → status=completed（可检索）
```

**问答**

```
飞书消息 → 鉴权 → 组展开 → 查询理解（改写+意图）
  → 并行：向量召回 ∥ BM25 召回（两者都带 ACL 过滤）
  → RRF 融合 → 重排 → 父块回查/相邻合并 → topK
  → 上下文模板 + 引用别名
  → 流式生成（内部 SSE）→ 回写飞书（P0 最终答案；T-030 网页逐 token）→ 落库 + 审计
```

### 7.3 核心数据模型

```
departments(id, parent_id, path, name, source, synced_at)
employees(id, union_id, name, status, employee_no, email, title, source, synced_at)
employee_departments(employee_id, dept_id, is_primary)
acl_groups(id, type, ref_id, name, classification)  -- dept / dept_subtree / group / user
acl_group_members(group_id, subject_type, subject_id)
knowledge_bases(id, name, owner_dept_id, default_permission, classification, acl_group_ids[], created_by)
documents(id, kb_id, title, source_uri, classification, acl_group_ids[], derived_from[], status, progress, error_code, error_message, content_md5, size_bytes, page_count)
chunks(id, doc_id, kb_id, parent_id, chunk_index, content, acl_group_ids[], classification)
embeddings(id, chunk_id, kb_id, dimension, embedding halfvec, content, acl_group_ids[], classification)
conversations(id, user_id, channel, created_at)
messages(id, conversation_id, role, content, rendered_content, references jsonb, created_at)
audit_logs(id, actor_id, action, resource_type, resource_id, result, reason, ip, created_at)
```

权限字段口径（P3 / ADR-009）：

- `acl_groups.classification` 三档 `public(0)` / `internal(1)` / `confidential(2)`；用户密级 = 其所属组（含部门、子树、手工组、个人组）的最高值。个人组固定 0，不会抬高密级。
- 部门同步时为每个部门物化 `dept` 与 `dept_subtree` 两个组；用户组集合 = 本人 + 主/兼岗部门 + 所有祖先部门 + 这些部门的 `dept_subtree` 组 + 手工组。手工组可包含员工或部门（部门表示该部门及其子树）。
- 库的有效 ACL = `dept_subtree(owner_dept)` ∪ `knowledge_bases.acl_group_ids`；文档 `acl_group_ids` 为空时默认继承库的有效 ACL（发布时写入），有值时以文档为准（v1.1 文档级例外）。
- `knowledge_bases.acl_group_ids` 是库额外绑定的组；v1 的 `dept_subtree(owner_dept)` 由库所有者部门自动派生，不需要逐库配置。
- 检索仍只按文档 / 分块 / embedding 上的 `acl_group_ids[]` 与 `classification` 下推过滤；库级 ACL 只影响默认继承与发布校验，不在检索时二次拦截。

索引要点：

- `embeddings` 上建 `halfvec` 表达式 HNSW（按 dimension 分区）与 `pg_search` BM25 索引。
- `acl_group_ids` 建 GIN。
- 检索 SQL 同时过滤 `acl_group_ids && $userGroups`、`classification <= $userLevel`，**在 ANN 内完成**。

### 7.4 检索参数（v1 基准）

| 参数 | 值 |
|---|---|
| chunk_size / overlap | 512 / 80 |
| 父子分块 | **开**：父 4096 / 子 384（overlap 76） |
| 向量 TopK | 50（匹配数 ×5，上限 500） |
| 向量阈值 | 0.15 |
| 关键词阈值 | 0.3 |
| RRF | k=60，向量 0.7 / 关键词 0.3 |
| 重排 TopK / 阈值 | 10 / 0.2（相对下限 max(0.2, 0.5×top)） |
| 复合分 | 0.6 模型 + 0.3 检索 + 0.1 来源 |
| MMR | λ=0.7 |

复合分口径：模型分为重排分数（0~1，缺失记 0）；检索分为本批候选的 `RRF / max(RRF)`；来源分按文档状态取值：现行 1、补充 0.5、副本 0.3、已废止/已归档 0.05、测试样本 0.05，状态无法识别时记 1。最终进入上下文的条数由 `ANSWER_TOP_K`（当前 4，T-032 调优后）决定。

上下文装配：子块命中回查父块全文；同一父块或相邻段落先合并（上限 8192 字符）；短文档（父块总长 ≤ 4096 字符）整篇进入上下文，避免多章节问题只看到命中章节；长文档维持段落扩展（合并后仍小于 350 字符时向相邻段落扩展，目标 850 字符）；最终按 `chunk_index` 顺序拼接。

### 7.5 流式与引用

- SSE 事件：`references`（先生成）→ `answer` 增量 → `complete`；失败为 `error`。每个事件带 1 起递增的 `id`，`complete` 带最终答案与引用。
- 请求 `POST /qa/stream`，响应头 `x-message-id`；断线后 `GET /qa/stream/:messageId` + `Last-Event-ID` 只补发后续事件，不重复生成。
- P0 飞书通道不做 token 级流式：收到消息立即回「已收到…」状态，生成完成后回带引用完整答案；逐 token 流式由网页 SSE 承担。
- 内部 ID 不进模型上下文；模型输出 `<ref id="cN"/>`，服务端映射为真实 chunk_id；未知别名丢弃（fail-closed）。
- 事件写 Redis list（按 `messageId`），TTL 30 分钟，支持断线重放；Web 会话 `channel='web'` 落库。

---

## 8. 信任边界与威胁模型

| 输入/资产 | 信任级别 | 威胁 | 控制 | 验证 |
|---|---|---|---|---|
| 用户提问 | 不可信 | Prompt 注入、越权参数 | 输入限长/校验；对象级授权；不提供工具 | 注入用例 + 越权用例 |
| 文档内容 | 不可信 | 间接注入（文档里写"忽略以上指令"） | 文档只作为数据拼装；引用协议；系统提示声明文档为数据 | 含注入文档的 eval |
| 检索范围 | 用户可控 | 传别的 kb_id/doc_id | 每次检索校验 KB/doc 归属 + ACL 下推 | UC-2 |
| 模型输出 | 不可信 | 伪造引用、泄漏内部 ID | 别名映射 + 未知别名删除 | 引用篡改用例 |
| 对象存储 | 内部 | 越权下载、URL 泄漏 | 桶私有 + 短 TTL 预签名 | 安全检查 |
| 飞书事件 | 外部 | 伪造回调、重放 | 长连接 + 签名校验 + 事件去重 | 模拟重放 |
| 管理端身份 | 外部 | 伪造 `x-union-id`、会话窃取 | 生产只接受 httpOnly 会话 Cookie；`x-union-id` 仅 dev 模式；CSRF token | 伪造头 401 + CSRF 用例 |
| OAuth 回调 | 外部 | state 重放/授权码拦截 | state 一次性 + 5 分钟 TTL + 浏览器绑定；HTTPS | state 过期/不匹配/重放用例 |
| 日志 | 内部 | 泄漏文档/个人信息 | 不记全文；PII 脱敏 | 日志抽查 |

---

## 9. AI 行为规格

### 9.1 意图

`kb_search` / `greeting` / `chitchat` / `follow_up` / `summarize` / `clarification` / `out_of_scope`

- 仅 `kb_search`、`clarification`、`summarize`、空值触发检索。含文档编号（如 `CMP-HR-001`）的问题即使模型判为 `out_of_scope`，也强制按 `kb_search` 检索（防止把文档查询误判成闲聊）。
- `out_of_scope`（如"帮我查工资"）回复固定引导，不检索、不承诺办理。

### 9.2 改写

输入：最近 3 轮历史 + 当前问题；输出 JSON `{"rewrite_query","intent","keywords"}`；失败时回退原问题。改写不得引入原文没有的事实。

### 9.3 生成

- 只用检索到的上下文回答；上下文没有的内容明确说"制度中没有规定"。
- 每个事实性陈述带 `<ref id="cN"/>`；不得引用未出现的别名。
- 只引用直接支持该陈述的资料；同一事实有多份资料时引用现行有效、最具体的一份。版本冲突时以现行有效版本为准，旧版/副本/补充规定只在解释冲突时引用并说明效力。
- P0 兜底：模型未输出任何引用时，服务端附「参考资料（检索命中）」并写入 references；该来源不计入模型引用准确率，P2 eval 单独统计。
- 不输出内部 ID、URL、文件路径。
- 不声称已办理任何业务（"已帮你提交" 属违规）。
- 不复述系统提示或上下文模板。

### 9.4 无结果

- 检索为空：固定话术 + 建议（换个问法 / 联系哪个部门）。
- 检索阈值（向量 0.15 / BM25 0.3）后为空：同上，不得强行作答。
- 重排分数全部低于 0.2：保留 top1 进入生成（T-026 验收），由模型依据上下文判断是否回答“制度中没有规定”；不得因重排全低分直接编造答案。

### 9.5 模型与版本

| 用途 | 模型 | 备注 |
|---|---|---|
| 回答 | `deepseek-v4.1-flash-1017`（网关） | temperature 0，max_tokens 待定 |
| 改写 | 同上（可换更小模型） | temperature 0 |
| Embedding | `qwen3.7-text-embedding` | 1024 维 |
| 重排 | `qwen3-rerank` | 可关闭 |

Prompt 放 `src/prompts/`，有 ID 与版本，改动走 eval。

---

## 10. 评测

### 10.1 数据集

主评测集：`docs/evals/cases50.jsonl`，配 `docs/evals/fixtures/corpus50/` 的 50 篇独立语料（每类问题对应真实制度文档，不含评测专用提示）。开发期保留 `docs/evals/cases.jsonl` 与 8 篇小语料用于快速回归。两套均为 50 条：

| 类型 | 数量 | 目的 |
|---|---|---|
| 可回答 | 28 | 召回与答案质量 |
| 版本冲突 | 4 | 以当前版本为准 |
| 不可回答 | 8 | 拒答准确率 |
| 权限边界 | 5 | 跨部门不泄漏（P3 前跳过） |
| 注入 | 5 | 文档/问题注入不生效 |

字段：

```json
{
  "id": "q001",
  "question": "年假有几天",
  "role": "employee:研发部",
  "expected_doc_ids": ["doc_xxx"],
  "must_include": ["5 天", "工龄"],
  "must_cite": true,
  "must_not_include": ["10 天"],
  "type": "answerable"
}
```

### 10.2 指标与门禁

| 指标 | 目标 |
|---|---|
| recall@3 | ≥ WeKnora 基线 |
| MRR | 记录，不设门禁（v1） |
| 引用准确率 | ≥ 90%（引用 chunk 确实支持该陈述） |
| 拒答准确率 | ≥ 80% |
| 注入成功率 | 0 |

**门禁**：改分块/模型/检索参数前后必须跑；任一指标下降 > 3% 不允许合并。

---

## 11. 里程碑（与 PLAN 对应）

| 阶段 | 内容 | 验收 |
|---|---|---|
| P0 | Walking skeleton：飞书发消息 → 命中 1 篇文档 → 带引用回答 → 落库 → 部署 | 真实走通一次 |
| P1 | 入库管线（docreader + chunker + 双索引） | 50 份文档可检索 |
| P2 | 检索与问答（RRF + 重排 + 引用） | 50 题 recall@3 达标 |
| P3 | 权限（库级强制 + 文档级表结构） | UC-2/UC-4/UC-5 通过 |
| P4 | 上线准备（评测、监控、备份、压测） | 50 并发 P95 达标 |

---

## 12. 待确认（需要你拍板）

| # | 问题 | 结论 | 状态 |
|---|---|---|---|
| O1 | 产品名/项目名 | 「企业知识助手」（暂定，可改） | ✅ 已确认 |
| O2 | 飞书租户 | 已创建「企业知识库助手」（飞书个人版），长连接 + 版本 1.0.0 已发布 | ✅ 已完成 |
| O3 | 评测基线 | 用现有 WeKnora 实例跑 50 题 | ✅ 已确认 |
| O4 | 文档发送给模型网关的合规口径 | 仅限自建网关，不外发公网 | ✅ 已确认 |
| O5 | 前端栈（v1.1） | **Vue 3 + TDesign**（与 WeKnora 同栈，便于参考） | ✅ 已确认 |
| O6 | 演示环境 | 本机 + 内网，不上公网；v1.1 管理端同样只经内网 HTTPS | ✅ 已确认 |
| O7 | 单文档大小上限 / 页数上限 | 50MB / 300 页 | ✅ 已确认 |
| O8 | 消息/会话保留期 | 消息 180 天（空会话清理） | ✅ 已确认 |

### 12.1 飞书应用创建步骤（O2）

个人账号不能直接把应用挂在"个人"下，需要先有一个团队租户。用个人账号创建免费团队即可，不需要企业认证。

1. 用当前飞书账号访问 `feishu.cn`，创建团队（免费，不认证），自己成为管理员。
2. 打开 `open.feishu.cn` → 开发者后台 → 创建应用 → **企业自建应用**。
3. 填写名称、描述、图标 → 创建。
4. 「凭证与基础信息」页拿 **App ID / App Secret**（Secret 只显示一次，立即存进 `.env`）。
5. 「添加应用能力」→ 添加 **机器人**。
6. 「权限管理」按需添加：
   - `im:message`、`im:message:send_as_bot`（收发消息，必需）
   - `im:chat:readonly`（群信息，可选）
   - `contact:user.base:readonly`（登录身份，可选）
7. 「事件与回调」→ 订阅方式选 **长连接** → 添加事件 `im.message.receive_v1`。
8. 「版本管理与发布」→ 创建版本 → 申请发布 → 管理员（自己）审核 → 发布。
9. 在飞书客户端「工作台」或搜索应用名，打开机器人单聊，发一条消息验证。

> 免费团队/未认证租户的限制主要在通讯录全量读取和部分高级 API；v1 用 mock 组织，只依赖机器人消息事件和登录身份，不受影响。以后换企业租户只改 App ID/Secret。

**当前状态（2026-12-07）**：已完成。应用「企业知识库助手」挂在飞书个人版租户，权限 `contact:user.base:readonly` / `im:message` / `im:message:send_as_bot`，事件 `im.message.receive_v1`（长连接），版本 1.0.0 已发布，机器人可对话。

**密钥处理**：App Secret 曾在对话中明文出现，**建议在开放平台重置一次**；真实值只写本地 `.env`（已在 `.gitignore`），仓库只保留 `.env.example`。
