# 企业知识助手 — Agent 工作规则

> 每次会话都会加载。控制在 140 行内，只写稳定事实；细节放 `docs/`。

## 项目一句话

在公司飞书里回答制度、流程、规定类问题：答案来自公司文档、带引用、按组织权限隔离。

## 脚手架

```yaml
scaffold: fullstack-engineering-playbook@1.1.0
skill_path: .agents/skills/fullstack-engineering-playbook
```

## 技术栈

- 运行时：Node 22 LTS（`.nvmrc` / `engines`）
- 语言：TypeScript `strict` + `noUncheckedIndexedAccess`
- 后端：NestJS 11（Express 适配器）
- 数据库：PostgreSQL 17 + ParadeDB（pgvector + pg_search）
- 数据访问：Prisma（CRUD）+ `$queryRaw`（向量 / BM25）
- 队列：BullMQ（Redis）
- 前端：Vue 3 + TDesign（**仅 v1.1**；v1 无管理界面）
- 测试：Vitest + testcontainers
- 部署：单机 Docker Compose

## 命令

> 目标约定，由 T-001 落地；落地前以 PLAN 为准。

```bash
pnpm dev          # 开发
pnpm test         # 单元测试
pnpm test:e2e     # 集成/E2E（真库）
pnpm typecheck    # tsc --noEmit
pnpm lint         # eslint
pnpm migrate      # 数据库迁移（含裸 SQL）
pnpm eval         # 跑 docs/evals
pnpm verify       # 全部门禁，提交前必跑
```

## 架构地图

- 入口：`src/main.ts`
- 业务模块：`src/modules/{ingest,retrieval,qa,acl,org,channel,auth,admin}`
- 数据访问：`src/infrastructure/{db,storage,queue,parser}`
- Prompt：`src/prompts/`（有 ID 与版本）
- 解析 sidecar：`docreader`（Python，gRPC 50051，黑盒）
- 共享契约：`docs/api/openapi.yaml`

## 技能索引

- 全部技能在 `.agents/skills/`：ZCode 会扫描工作区的 `.agents/skills/`，按技能名加载；遵循 `.agents` 约定的其他客户端也能读。
- 中文索引：`.agents/skills/INDEX.zh.md`（用途、触发场景、路径）。
- 命中技能名时优先按名加载；加载失败再按索引路径 Read。
- **任务开始前**：按 `INDEX.zh.md` 的「任务路由」加载对应技能/参考，并在报告中写「已加载：…」；未加载就开始写代码视为未完成。
- **每阶段开始前**：按 `docs/PLAN.md` §3.1 加载本阶段必加载技能；阶段内任务类型变化时按「任务路由」补加载。
- 技能只读；升级时整目录替换，不逐文件改。
- 与本项目冲突时以本文件 / `docs/adr/` 为准。

## 文件所有权

| 路径 | 所有者 | 可写 |
|---|---|---|
| `.agents/skills/**` | scaffold | 否，只读；升级时整目录替换 |
| `AGENTS.md` / `SPEC.md` / `PLAN.md` / `RUNBOOK.md` | 本项目 | 是 |
| `docs/adr/` | 本项目 | 追加，不改旧 ADR |
| `docs/evals/` | 本项目 | 追加，期望值人工确认 |
| `docs/api/openapi.yaml` | 本项目 | 生成，不手改 |
| `spikes/**` | 本项目 | 可改，仅用于验证 |

## 工作协议

### 需求

- 用户一次讲完，Agent 按 `docs/SPEC.md` 的章节归档；**只对缺口提问**。
- 权限矩阵、数据边界、AI 行为三节逐项确认，不能由 Agent 拍板。
- 每节确认后立即写入 SPEC，给 5 行以内 diff；不写提问过程与聊天记录。

### 计划

- 阶段 + 任务，写进 `docs/PLAN.md`。
- 每个任务必须有：依赖、自测点、交付物、状态。
- 一个任务不超过一天；超过就拆。
- 同一时间只允许一个任务处于「进行中」。

### 实现

- 开始前读：任务行 + SPEC 相关章节 + PLAN §3.1 的本阶段技能 + 一份 reference；报告里写「已加载 + 影响」。
- 逻辑/修 bug 先写失败测试；UI/探索先写验收清单。
- 完成后跑自测，push 分支 + PR，贴命令与输出摘要，状态改 `待复审`，附交付物路径；不口头说"做完了"。
- 只改任务范围内的文件；新需求先写进 SPEC 的开放问题。

### 变更

- 需求/行为变了：先改 SPEC，再改 PLAN，再改代码。
- 难回头的决策（存储、模型、权限来源、检索参数）：写 `docs/adr/`。
- AI 行为变了：更新 SPEC §9，跑 `docs/evals/`，记录基线对比。

### 复审与合并

- 每个任务完成后，编码 agent 派 **独立 reviewer subagent**（全新上下文、只读）按 `docs/REVIEW.md` 复审；reviewer 自己跑 `pnpm verify` 和任务专项命令。
- `APPROVE` + CI 全绿 → squash merge、任务改 `完成`，并**直接继续下一任务（不逐任务询问）**；`CHANGES_REQUESTED` → 修改后由新 reviewer 复审（最多 3 轮，仍不过升级用户）；仅阶段末、真阻塞、边界决策才停。

## 约定

- 一个功能一个模块；控制器薄，逻辑在 service，持久化在端口之后。
- 所有输入用 DTO 校验；只返回响应 DTO；错误走统一信封。
- 时间戳 `timestamptz`；金额用最小货币单位；迁移兼容当前部署代码。
- 集成测试连真 Postgres，不 mock 数据库。
- **文档用中文；代码、注释、commit message 用英文。**
- **权限相关改动必须附越权测试**（正向 + 反向）。
- **prompt / 模型 / 检索参数改动必须跑 eval**，并贴前后对比。

## 边界（必须先问人）

- 修改数据库 schema 或数据迁移
- 修改认证、授权、审计逻辑
- 修改 prompt、模型、检索参数、eval 基线
- 访问/修改生产数据、生产密钥，或删除/批量更新数据
- 引入新依赖、新 ORM、新框架
- **修改 docreader 镜像 / proto**
- **在非本地环境开启 `LOG_FULL_CONTENT`**

## 完成定义

- [ ] 契约、实现、测试、文档同一变更内完成
- [ ] 单元测试 + 集成测试 + 一条失败路径
- [ ] 错误统一信封，日志带 request_id
- [ ] 迁移向后兼容，回滚路径明确，新路径可观测
- [ ] 涉及权限：越权用例通过
- [ ] 涉及 AI：eval 未回退
- [ ] reviewer APPROVE + CI 全绿；阶段末先做简化/质量/目录/注释收尾 + 交接，再用户验收

## 文档索引

- `docs/SPEC.md` / `docs/PLAN.md` / `docs/RUNBOOK.md` / `docs/REVIEW.md`：规格、计划、运维、复审
- `docs/LAUNCH-CHECKLIST.md`：v1 上线检查与证据（T-044）
- `docs/pilots/`：混合权限库试点配置、Day-0 证据与 7 天观察记录（T-048）
- `docs/adr/` / `docs/evals/` / `docs/api/openapi.yaml`：决策、评测、契约；`spikes/`：P0 前的三个方案级验证
