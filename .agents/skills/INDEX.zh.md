# 技能索引（中文）

> 本目录是**只读参考**：`SKILL.md` 保留上游英文原文，便于与上游同步；本文件与项目 `AGENTS.md` 里的约定用中文。修改技能请提上游，或在项目里写 ADR 覆盖。

## 如何解析一个技能名

路由表里出现「技能 `xxx`」时，按以下顺序找到它：

1. 运行时按技能名加载（ZCode 扫描 `<repo>/.agents/skills/`，`SKILL.md` 的 `name` 即技能名）
2. 加载失败时，按本文件「技能清单」的路径 Read 对应 `SKILL.md`
3. 仍找不到时，才考虑用户级 `~/.zcode/skills/`

**读法**：先读该目录的 `SKILL.md`；只在它明确要求时，再读同目录 `references/` 下的文件。不要一次读完所有技能。

## 任务路由（任务类型 → 先加载）

| 任务 | 先加载 |
|---|---|
| 仓库骨架 / CI / 发布 | `ci-cd-and-automation`；`fullstack-engineering-playbook` → `references/nestjs-architecture.md` |
| NestJS 模块 / DI / Guard / 配置 | `fullstack-engineering-playbook` → `references/nestjs-architecture.md` |
| 数据库 / 迁移 / 索引 / 慢查询 | `fullstack-engineering-playbook` → `references/postgresql-data-layer.md` |
| API / DTO / 契约 | `api-and-interface-design` |
| 前端（v1.1，Vue） | `frontend-ui-engineering`（只取设计原则；Vue 约定见项目 ADR） |
| 测试 / 修 bug | `test-driven-development`；调试用 `debugging-and-error-recovery` |
| 权限 / 鉴权 / 输入校验 | `security-and-hardening` |
| 监控 / 告警 / 上线 | `observability-and-instrumentation`；`production-operations.md` |

**闸门**：任务开始前，在报告里写「已加载：<技能 / reference>」；没有加载就开始写代码，视为任务未完成。

## 技能清单

| 技能 | 用途 | 什么时候命中 | 路径 |
|---|---|---|---|
| `fullstack-engineering-playbook` | 总入口：技术栈默认值、文档协议、路由表 | 开新项目、横跨多层的任务、不确定读哪份参考 | `.agents/skills/fullstack-engineering-playbook/SKILL.md` |
| `spec-driven-development` | 先写规格再写代码 | 新项目/新功能、需求模糊、要拆能力地图 | `.agents/skills/spec-driven-development/SKILL.md` |
| `planning-and-task-breakdown` | 把规格拆成有序、可验收的任务 | 有 SPEC、需要排期与依赖、任务太大不知从哪下手 | `.agents/skills/planning-and-task-breakdown/SKILL.md` |
| `incremental-implementation` | 小步交付、每步可验证 | 改动超过一个文件、要开 feature flag、想一次写太多 | `.agents/skills/incremental-implementation/SKILL.md` |
| `test-driven-development` | 红-绿-重构 | 写逻辑、修 bug、改行为；**先写失败测试** | `.agents/skills/test-driven-development/SKILL.md` |
| `code-review-and-quality` | 多维度代码评审 | 合并前；评审自己/他人/agent 写的代码 | `.agents/skills/code-review-and-quality/SKILL.md` |
| `security-and-hardening` | 安全加固与威胁建模 | 处理用户输入、鉴权、会话、第三方集成、OWASP、隐私合规 | `.agents/skills/security-and-hardening/SKILL.md` |
| `api-and-interface-design` | 稳定的 API / 模块边界 | 设计 REST/GraphQL、定义 DTO、前后端契约 | `.agents/skills/api-and-interface-design/SKILL.md` |
| `frontend-ui-engineering` | 生产级可访问 UI | 写页面/组件、响应式、WCAG、状态管理 | `.agents/skills/frontend-ui-engineering/SKILL.md` |
| `documentation-and-adrs` | ADR 与文档漂移检测 | 记录不可逆决策、改公开 API、文档可能过期 | `.agents/skills/documentation-and-adrs/SKILL.md` |
| `ci-cd-and-automation` | CI/CD 与质量门禁 | 搭流水线、配测试/构建/发布 | `.agents/skills/ci-cd-and-automation/SKILL.md` |
| `debugging-and-error-recovery` | 系统化根因定位 | 测试挂了、构建坏了、昨天还好今天不行 | `.agents/skills/debugging-and-error-recovery/SKILL.md` |
| `code-simplification` | 不改变行为的前提下简化 | 代码能跑但难读、嵌套太深、复杂度堆积 | `.agents/skills/code-simplification/SKILL.md` |
| `observability-and-instrumentation` | 日志/指标/追踪/告警 | 上线需要证据、线上问题查不出原因 | `.agents/skills/observability-and-instrumentation/SKILL.md` |

## 项目级覆盖（重要）

本项目的技术栈与上游默认不同，冲突时**以项目为准**，并在 `docs/adr/` 记录：

- 前端是 **Vue 3 + TDesign**，`frontend-ui-engineering` 只取设计原则、可访问性清单与验收思路，**不取 React/TSX 代码结构**（`references/` 里的 React 示例同理）。
- 数据层是 **Prisma（CRUD）+ 原生 SQL（向量/BM25）**，`postgresql-data-layer` 的 `pgvector`/`ParadeDB` 部分以本项目 SPEC 为准。
- 文档语言：面向人的文档用中文；代码、注释、commit message 用英文；技能原文保持英文。

## 上游与升级

- 来源：https://github.com/addyosmani/agent-skills（MIT，见 `LICENSE-UPSTREAM`）
- 固定 commit：`57d90c8b288b6d87787e6451f24af6e095ef4488`
- 升级方式：整目录替换，不手改内容；中文说明只落在本文件与项目 `AGENTS.md`。
- 新增技能时：先确认项目真的会命中，再 vendor；不要为了"齐全"把所有技能都放进来。
