# ADR-009: P3 权限落地——组密级、库绑定额外组、部门子树组物化

## 状态

Accepted

## 日期

2026-12-10

## 背景

- ADR-005 定了"主体是组、判定 = 组交集 AND 密级、ACL 下推检索"；P3（T-033~T-038）要把它变成可运行、可解释、可审计的实现。
- 原 schema 的 `acl_groups` 没有密级字段，`knowledge_bases` 没有"库绑定的组"字段，`audit_logs` 没有拒绝原因；SPEC §3.3 要求"用户密级取所属组的最高值"，§3.2 要求"库绑定的组 + 角色"。
- 用户组集合 = 本人 + 主部门 + 兼岗部门 + 所有祖先部门 + 手工组（SPEC §3.1）。部门树最多 3 层，400 人以内，组集合小。

## 决策

1. **`acl_groups.classification smallint 0..2`**：用户密级 = 所属组最高值。个人组（type=`user`）固定 0，不抬高密级；部门组按 HR 同步值；手工组按平台配置值。
2. **`knowledge_bases.acl_group_ids uuid[]`**：库额外绑定的组。库的有效 ACL = `dept_subtree(owner_dept)` ∪ `acl_group_ids`。该值只用于"文档默认继承 + 发布校验"，检索时不作为第二道拦截（避免库级与文档级重复判定）。
3. **部门子树组物化**：同步时为每个部门建 `dept` 和 `dept_subtree` 两个 ACL 组。用户展开时把自己所在部门及所有祖先部门的 `dept` + `dept_subtree` 组都放进组集合；这样"文档 ACL 含某部门子树组"在 SQL 里就是普通数组交集。
4. **手工组可包含员工或部门**：`acl_group_members.subject_type='employee'|'dept'`；`dept` 表示该部门及其子树。用于项目组、HRBP 组、以及平台管理员/知识管理员。
5. **管理员用 ACL 组表达**：`平台管理员` 手工组拥有全平台管理权；`知识管理员` 手工组成员可管理自己所在部门（含子树）名下的知识库。不新增角色表；HTTP 的 `x-union-id` 只作为本地/内网开发通道的身份声明，服务端必须解析为 active 员工并自行展开组与密级，飞书长连接是 v1 唯一真实身份来源。
6. **审计记 `reason`**：拒绝、管理、登录事件写 `audit_logs`；`reason` 保存可解释原因（如 `ACL_GROUP_MISMATCH`、`CLASSIFICATION_TOO_LOW`、`EMPLOYEE_INACTIVE`）。
7. **迁移回填**：为已有部门补 `dept`/`dept_subtree` 组；把 `acl_group_ids` 为空的已有文档/chunk/embedding 回填为所属库 `dept_subtree(owner_dept)`，避免 ACL 生效后旧数据全部不可见。找不到 owner 部门组的库保持空 ACL（fail-closed）。

## 备选方案

### A. 用户密级存 `employees.classification`

- 优点：一列直读，查询简单。
- 缺点：与 SPEC §3.3"取所属组最高值"冲突；调岗/加组要同时改人；审计无法解释"哪个组给了这个密级"。
- 否决原因：权限来源不可解释。

### B. 每条查询递归展开部门树，不物化子树组

- 优点：少一类组，部门树变化即时生效。
- 缺点：检索 SQL 要带递归 CTE 或应用层展开成 ID 集合；组集合与文档 ACL 的匹配逻辑分散在两类对象上。
- 否决原因：ACL 下推要保持普通数组交集，便于 GIN 索引与测试。

### C. 新增 `employee_roles` 角色表

- 优点：管理员语义显式。
- 缺点：多一处 schema 与同步逻辑；P3 不要求角色管理界面。
- 否决原因：ACL 组已能表达"谁属于哪个管理组"，先把能力做进现有模型，P5 若需要再升级。

## 后果

- 正面：权限判定只有一条路径（组集合 + 密级 + 文档 ACL），检索 SQL 不新增分支；拒绝原因可解释、可审计；v1.1 文档级 ACL 只需开放逐篇 `acl_group_ids` 配置。
- 负面/代价：
  - 同步要为每个部门多维护一个组；组织树大时组行数约 2×部门数。
  - 库 owner 部门的父部门默认看不到子部门库的文档（除非显式加组）；建库时要按权限边界选 owner。
  - 管理员默认不绕过文档 ACL 读取；管理动作与读取权限分离。
- 需要跟进：
  - T-035 必须覆盖 SPEC §3.3 三行例子与"同库两篇不同 ACL"。
  - T-034 的对账要能发现"组行缺失/密级漂移/部门归属漂移"。
  - P5 的 ACL 变更重索引（T-046）仍待做；P3 只保证发布时写入正确 ACL。

## T-034 同步模式补充（2026-12-11）

- **全量**：worker 启动时和慢周期（默认 300s）执行；对空快照 fail-closed，缺失的 `source=hr-mock` 员工置 `left` 并清空部门/手工组关系。
- **增量**：默认 60s；读 Redis cursor（`org:sync:cursor`）后只应用员工变更（含调岗、离职移除）。部门树或手工组变更属于结构性变更，升级为全量，避免把半棵树写进去。
- **对账**：`inspect` 比对部门/员工状态/部门关系/组与成员；发现 drift 即全量修复。历史离职员工（`status=left` 且不在快照）与从 HR 移除的部门都保留，不算 drift；"不在快照但仍 active"的员工、"应有但缺失"的部门才算 drift。
- **隔离**：同步只写 `source=hr-mock` 的数据；demo/eval 员工不受影响。cursor 丢失只会触发下一次全量，不会放宽权限。
- **可观测**：升级全量、对账修复、失败都在 worker 日志里带 reason；手工入口 `pnpm org:sync -- --incremental|--full|--reconcile`。

## T-035 权限判定与鉴权补充（2026-12-11）

- **单一路径**：`AclService` 解析员工 → 部门闭包 + 手工组（含嵌套组）→ 组集合 + 密级；`canReadDocument` 同时检查组交集与密级，拒绝返回机器可读原因（`ACL_GROUP_MISMATCH` / `CLASSIFICATION_TOO_LOW` / `EMPLOYEE_INACTIVE`）。
- **scope 必填**：检索 service 的向量/BM25/混合路径都要求 `{aclGroupIds, maxClassification}`；为空集合时 SQL 交集为空，天然 fail-closed。父块上下文读取也带同一 scope。
- **拒绝探测**：scoped 召回为空时才做一次无 ACL 的元数据探测（带原阈值，只取文档 id/标题），用于 SPEC §3.7 的可解释拒绝；正文不返回、不进入生成、不落库。
- **鉴权**：`EmployeeAuthGuard` 把 `x-union-id` 解析为 active 员工并挂到请求；未知/离职 → 401/403。飞书通道由 QaService 返回权限话术（不落会话）；HTTP SSE/上传接口由守卫拒绝。管理员能力（KB 管理）在 T-036 叠加。
- **重放归属**：SSE `messageId` 不再等同 bearer；注册时写 owner（Redis），重放必须同员工，否则 403。
- **安全网**：含文档编号的问题强制 `kb_search`；模型输出"制度中没有规定"且存在未授权命中时，替换为权限话术，避免把越权说成"没有制度"。
- **评估工具**：`eval-tune` 用"KB 全量组并集 + 最高密级"构造 scope，仅用于离线调参；生产路径不允许这样构造。

## T-036 库级 ACL 与发布校验补充（2026-12-11）

- **有效 ACL**：库的有效组 = `dept_subtree(owner_dept)` ∪ `knowledge_bases.acl_group_ids`。新文档默认继承；显式 `acl_groups` 优先，且必须是已存在的组。
- **发布校验**：文档密级不得高于库密级；否则 422 `CLASSIFICATION_EXCEEDS_KB`，不创建 pending 行。
- **管理员范围**：`平台管理员` 组全局；`知识管理员` 组按**直属部门**（`UserAccess.directDepartments`，不含仅作为祖先的部门）及其子树授权。这样 HR 员工不会因为挂在根部门下而管理全公司。
- **管理 API**：`/admin/kbs` 的创建/更新/查询都走同一 `KbAdminService` 校验（字段、部门、组存在性、管理员范围）；上传/状态接口复用同一管理员判断。
- **失败关闭**：owner 部门缺少 `dept_subtree` 组时拒绝发布/管理（`KB_ACL_NOT_CONFIGURED`），要求先跑组织同步。

## T-037 权限预览补充（2026-12-11）

- 预览接口 `/admin/permissions/preview` 复用 `AclService.canReadDocument`，保证“预览说能看”和“检索真能召回”使用同一判定。
- 管理员范围与 KB 管理一致：平台管理员任意；知识管理员仅限文档所属库 owner 部门的直属部门子树。
- 未知员工返回 `EMPLOYEE_NOT_FOUND`（不抛 404），离职返回 `EMPLOYEE_INACTIVE`，文档不存在才 404。
- 返回组、部门、密级等上下文，便于解释“为什么看不到”；不返回文档正文。

## T-038 审计补充（2026-12-11）

- 审计事件：`auth.login`、`qa.answer`（仅拒绝，含跨员工重放）、`document.upload`（成功/拒绝）、`document.status`（拒绝）、`kb.create`/`kb.update`、`admin.denied`、`audit.read`、`permission.preview`。
- 拒绝必带 reason（机器码）：`EMPLOYEE_NOT_FOUND` / `EMPLOYEE_INACTIVE` / `ACL_DENIED` / `FORBIDDEN` / `CLASSIFICATION_EXCEEDS_KB` / `INVALID_ACL_GROUP` / `KB_ACL_NOT_CONFIGURED` 等。
- 写入 best-effort，不阻断主流程；失败打 error 日志（P4 接告警）。
- 查询仅平台管理员；按 `actorId/action/resourceType/resourceId/result/from/to` 过滤，时间倒序 keyset 分页，单页 ≤100。
- `messageId` 重放归属、离职拒绝等安全事件都通过 `auth.login`/`qa.answer` 留痕。

## 参考

- SPEC §3.1~§3.7、§7.3；PLAN T-033~T-038；ADR-005
- 迁移：`db/migrations/20261210150000_p3_acl_foundation.sql`
