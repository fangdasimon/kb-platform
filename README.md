# 企业知识助手

在飞书里回答公司制度、流程、规定类问题：答案来自公司文档、带引用、按组织权限隔离。

## 当前状态

- ✅ 规格、计划、运维手册、8 条 ADR、50 条评测用例已完成
- ✅ 三项方案级验证（docreader gRPC / 飞书长连接 / PG 双索引）已通过
- ✅ P0 完成：T-001~T-011 + 飞书交互修复 + 阶段收尾；下一阶段 P1（见 `docs/handoffs/P0.md`）

## 仓库职责

- **本仓库是唯一工作副本**：规格、计划、代码、状态都以这里为准。
- `~/project/github/learn-kb/kb-platform-starter` 是**种子快照**，只用于开下一个项目；不参与日常开发，也不双向同步。
- 发现值得复用的通用改进时，改一次种子即可，不做持续同步。

## 本地部署

```bash
cp .env.example .env   # 填真实值；.env 已在 .gitignore
docker compose -f deploy/compose.yml up -d --build
# PostgreSQL/ParadeDB、Redis、MinIO、docreader、迁移、demo 种子、api 一次起好
pnpm smoke             # 注入一条飞书文本事件，断言带引用的回答和落库
docker compose -f deploy/compose.yml logs -f api
```

停止：`docker compose -f deploy/compose.yml down`（加 `-v` 会清空本地数据卷）。

只起依赖、在本机跑应用时：

```bash
docker compose -f deploy/compose.yml up -d postgres redis minio docreader
brew install dbmate                          # 一次性；CI 用固定版本
pnpm migrate                                 # 应用 db/migrations 下的纯 SQL 迁移
pnpm dev
pnpm web:dev                                 # 管理端前端（Vite 5173，代理到 3000；v1.1）
pnpm web:build                               # 构建 web/dist，由 API 在 /ui/ 托管
```

迁移用 dbmate，Prisma 只负责 Client 生成与 CRUD；不要使用 `prisma migrate dev`（见 `docs/adr/0008`）。

然后按顺序读：

1. `AGENTS.md` — 技术栈、命令、边界、工作协议
2. `docs/SPEC.md` — 产品规格（权限矩阵、数据边界、AI 行为）
3. `docs/PLAN.md` — 任务、状态、阶段 SOP

每个任务完成后贴自测证据，状态改「待复审」；没有证据不算完成。

## 目录

| 路径 | 内容 |
|---|---|
| `AGENTS.md` | Agent 工作规则（每次会话加载） |
| `docs/SPEC.md` | 产品规格 |
| `docs/PLAN.md` | 实施计划 + 阶段 SOP |
| `docs/RUNBOOK.md` | 发布 / 回滚 / 备份 / 告警 / 故障 |
| `docs/adr/` | 8 条不可逆决策 |
| `docs/evals/` | 50 条评测用例 + 口径 |
| `db/migrations/` | 纯 SQL 迁移（dbmate） |
| `prisma/` | Prisma Client schema（只用于 CRUD，不作为迁移事实源） |
| `.agents/skills/` | 技能（ZCode 自动扫描，按名加载）+ 中文索引 |
| `spikes/` | P0 前的三个验证脚本与结果 |

## 关键约束

- 文档用中文；代码、注释、commit message 用英文。
- 权限相关改动必须附越权测试；prompt / 模型 / 检索参数改动必须跑 eval。
- 技能只读：`.agents/skills/` 整目录替换升级，不逐文件改。
- 不动 `docs/SPEC.md` 的已确认决策，除非先讨论。
- 生产环境 `LOG_FULL_CONTENT=false`；开发期可开。
