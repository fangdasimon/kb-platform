---
name: fullstack-engineering-playbook
description: 全栈 TypeScript 项目交付手册与脚手架入口。用于开启新项目、搭建仓库与文档骨架、设计 REST 接口与 DTO、实现或重构 NestJS 模块、设计 PostgreSQL 表结构/索引/迁移、排查慢查询、为上线做加固（可观测性、健康检查、优雅停机、韧性、安全、发布回滚）、设计 AI 功能（RAG、问数、eval、prompt 版本、成本与护栏），以及任务横跨多层需要统一约定时。包含路由表、默认技术栈、文档协议，并按需加载 NestJS、PostgreSQL、轻运维、AI 核心四份参考。
---

# 全栈工程手册

## 这个技能是什么

一套“怎么把 TypeScript 全栈项目做到生产级”的按需指导，外加新项目脚手架的使用说明。它提供默认值和底线，不替代项目自己的约定。

`references/` 是**只读参考**，不要修改。项目需要偏离时，写进项目的 `AGENTS.md`、`SPEC.md` 或 ADR。

## 怎么用

1. 读下面的路由表，匹配**唯一一个**主章节。
2. 只读命中那一份 reference；不要一次读完。
3. 先读项目 `AGENTS.md`，再读 `docs/SPEC.md` 和 `docs/PLAN.md` 的相关部分。
4. 不要读与当前任务无关的 reference。
5. 项目约定与本手册冲突时，以项目为准；偏离写 ADR。
6. 宣告完成前，跑一遍本文末尾的「完成定义」。

**优先级：** 项目约定 → 已接受的 ADR → 本手册 → 通用偏好。

## 路由表

> **技能名解析**：先按技能名加载（ZCode 扫描 `.agents/skills/`）；失败再查项目 `AGENTS.md` 的技能索引或 `.agents/skills/INDEX.zh.md`，按路径 Read 对应 `SKILL.md`。

| 任务 | 读什么 |
|---|---|
| 开新项目、搭仓库和文档骨架 | 本文 §新项目启动 + 脚手架仓库的 `project-template/` |
| 需求、范围、权限、非功能指标 | 项目里的 `docs/SPEC.md` |
| 阶段、任务、依赖、验收、当前状态 | 项目里的 `docs/PLAN.md` |
| 发布、迁移、回滚、备份、故障处理 | 项目里的 `docs/RUNBOOK.md` → 轻运维 reference |
| NestJS 模块、DI、控制器、守卫、拦截器、错误、配置、测试 | `references/nestjs-architecture.md` |
| PostgreSQL 表结构、索引、迁移、事务、N+1、慢查询、连接池 | `references/postgresql-data-layer.md` |
| 上线、可观测性、告警、备份、回滚 | `references/production-operations.md` |
| 通用 AI：模型网关、prompt、eval、成本、护栏 | `references/ai-feature-engineering.md` |
| 前端组件、布局、响应式、无障碍、UI 状态 | 技能 `frontend-ui-engineering` |
| REST/GraphQL 接口、DTO、分页、版本化 | 技能 `api-and-interface-design` |
| 需求 → spec | 技能 `spec-driven-development` |
| 任务拆分、依赖图、里程碑 | 技能 `planning-and-task-breakdown` |
| 增量实现、小步提交 | 技能 `incremental-implementation` |
| 测试、红绿重构 | 技能 `test-driven-development` |
| 代码评审 | 技能 `code-review-and-quality` |
| 安全加固、威胁建模 | 技能 `security-and-hardening` |
| CI/CD、质量门禁 | 技能 `ci-cd-and-automation` |
| 调试、根因定位 | 技能 `debugging-and-error-recovery` |
| ADR、README、文档漂移 | 技能 `documentation-and-adrs` |
| 可读性重构 | 技能 `code-simplification` |

**文件级触发：**

- `*.controller.ts` / `*.module.ts` / `*.service.ts` → NestJS reference
- `schema.prisma` / `*.sql` / `migrations/` → PostgreSQL reference
- `Dockerfile` / 部署清单 / 健康检查 / 告警 → 轻运维 reference
- `prompts/` / `evals/` / 模型调用 → AI 核心 reference
- RAG / 问数 → 项目 SPEC/PLAN（按项目定义）

## 默认技术栈

按项目覆盖，不要按文件覆盖。

| 层次 | 默认 | 说明 |
|---|---|---|
| 运行时 | Node 22+ LTS | `.nvmrc` + `engines` 锁定 |
| 语言 | TypeScript `strict` | 加 `noUncheckedIndexedAccess` |
| 后端 | NestJS 10/11 | 默认 Express 适配器 |
| 数据库 | PostgreSQL 16/17 | `timestamptz`，约束在库里 |
| 数据访问 | Prisma（CRUD 为主）/ Kysely、Drizzle（SQL 优先） | TypeORM 只用于存量 |
| 校验 | 边界 `class-validator`；env 用 Zod | 每个边界一套 schema |
| API 文档 | `@nestjs/swagger` 从 DTO 生成 | 规范是构建产物 |
| 日志 | `nestjs-pino` 结构化 JSON | 每行带 request ID |
| 测试 | Jest 或 Vitest；数据库用 testcontainers | 集成测试连真库 |
| 部署 | Docker + 托管 PaaS / 单机 Compose | 健康检查 + 优雅停机 |

## 文档协议

三份核心文档，各回答一个问题：

| 文件 | 回答 | 加载时机 |
|---|---|---|
| `AGENTS.md` | 在这个仓库里怎么写、什么不能碰 | 每次会话 |
| `docs/SPEC.md` | 做什么、给谁、边界、架构、AI 行为 | 做功能时读相关章节 |
| `docs/PLAN.md` | 分几个阶段、每个任务怎么验收、现在到哪 | 每次开工 |

写入规则（写进项目 `AGENTS.md`）：

- 需求：用户一次讲完，按 SPEC 章节归档，只对缺口提问；每节确认后立即写 SPEC，给 5 行以内 diff。
- 三节必须逐项确认：权限矩阵、数据边界、AI 行为。
- 计划：阶段和任务写入 PLAN，每个任务有依赖、自测点、交付物、状态。
- 实现：任务完成跑自测，状态改 `待验收`，附证据；不口头说“做完了”。
- 变更：先改 SPEC，再改 PLAN，再改代码；难回头的决策写 ADR。

## 跨层底线

1. **契约先行。** 先定请求/响应类型和错误语义，再写实现。
2. **边界必校验。** 不接受未校验的 body/query/param，不信任客户端传的归属 ID。
3. **只返回 DTO。** 不把 ORM 实体、数据库行、内部字段暴露出去。
4. **一套错误信封。** `{ error: { code, message, details, requestId } }`，5xx 不泄漏内部信息。
5. **密钥不进代码。** 配置启动时校验，缺失即崩；生产值来自密钥管理。
6. **每个出站调用有超时。** HTTP、数据库、缓存、队列，一个都不能少。
7. **写操作幂等。** 创建/支付类接口带幂等键；重试不会重复产生副作用。
8. **约束落在数据库。** `NOT NULL`、`CHECK`、`UNIQUE`、`FOREIGN KEY` 不只写在应用层。
9. **迁移向后兼容。** 扩展 → 回填 → 切换 → 收缩。
10. **没有测试不算完成。** 逻辑有单元测试，数据层有真库集成测试，关键路径有 e2e。

## 新项目启动

1. **放技能。** 团队：`mkdir -p .agents && cp -R skills .agents/`；个人：装全局。
2. **复制模板。** 把 `project-template/` 复制到新仓库根目录。
3. **填 `AGENTS.md`。** 记 `scaffold`、`skill_path`、命令、所有权；技术栈已定，不需要重新讨论。
4. **需求 → SPEC。** 用户一次讲完，Agent 归档，只问缺口；三节逐项确认。
5. **计划 → PLAN。** 阶段、任务、依赖、自测、交付物、状态；P0 是 walking skeleton。
6. **实现。** 按 PLAN 逐条做；逻辑先写失败测试，UI 先写验收清单；完成后更新状态并附证据。
7. **上线 → RUNBOOK。** 发布、迁移、回滚、备份、告警、三个故障场景。

## 完成定义

一个功能同时满足以下条件才算完成：

- [ ] 契约已定义（DTO、错误码、OpenAPI）
- [ ] 路由有校验、对象级授权、声明式响应类型
- [ ] 业务逻辑在 service，持久化在端口之后，事务边界显式
- [ ] 迁移向后兼容，并已对生产级快照应用过
- [ ] 单元测试 + 真库集成测试 + 一条 e2e 失败路径
- [ ] 错误走统一信封，5xx 日志带 request ID 和堆栈
- [ ] 没有新增 `any`、`forwardRef`、`@Global()`，配置外没有 `process.env`
- [ ] 功能开关/配置默认值已设，回滚路径明确
- [ ] SPEC/PLAN 同一变更内更新
- [ ] 新路径在日志/指标/追踪里可见，并有办法告警

## 常见失败模式

| 症状 | 真实原因 | 纠正 |
|---|---|---|
| 代码能跑，但一改就崩 | 没有测试和契约 | 先补失败测试，再改 |
| 每个接口错误形状不同 | 没有统一错误策略 | 一个 filter、一个信封 |
| 上线后没人知道出了什么事 | 没有结构化日志和告警 | 先接日志/错误追踪，再加功能 |
| 迁移把线上锁死 | 大表直接 `ALTER` | 扩展-回填-切换-收缩 |
| token 账单失控 | 没有配额和缓存 | 按用户限额，加缓存和模型路由 |
| AI 答得“感觉不错” | 没有 eval | 建 20–50 条真实用例，改前先跑 |
| 知识库越用越不准 | 内容过期、权限配错 | 每个库有 owner，每月清理 |
| 文档写了很多没人看 | 职责重叠、没有读者 | 合并成 3 份，删空章节 |

## 文档索引

- `docs/SPEC.md`：做什么、给谁、权限、架构、AI 行为
- `docs/PLAN.md`：阶段、任务、依赖、自测点、交付物、状态
- `docs/RUNBOOK.md`：发布、迁移、回滚、备份、告警、故障处理
- `docs/adr/`：每个重要选择一页
- `docs/evals/`：AI 回归用例与最近一次结果
- `docs/api/openapi.yaml`：接口契约
