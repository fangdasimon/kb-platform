# 企业知识助手

在飞书里回答公司制度、流程、规定类问题：答案来自公司文档、带引用、按组织权限隔离。

## 当前状态

- ✅ 规格、计划、运维手册、7 条 ADR、50 条评测用例已完成
- ✅ 三项方案级验证（docreader gRPC / 飞书长连接 / PG 双索引）已通过
- ⏳ 代码从 `T-001` 开始，按 `docs/PLAN.md` 执行

## 从这里开始

```bash
cp .env.example .env   # 填真实值；.env 已在 .gitignore
```

然后按顺序读：

1. `AGENTS.md` — 技术栈、命令、边界、工作协议
2. `docs/SPEC.md` — 产品规格（权限矩阵、数据边界、AI 行为）
3. `docs/PLAN.md` — 48 个任务、状态、阶段 SOP

每个任务完成后贴自测证据，状态改「待验收」；没有证据不算完成。

## 目录

| 路径 | 内容 |
|---|---|
| `AGENTS.md` | Agent 工作规则（每次会话加载） |
| `docs/SPEC.md` | 产品规格 |
| `docs/PLAN.md` | 实施计划 + 阶段 SOP |
| `docs/RUNBOOK.md` | 发布 / 回滚 / 备份 / 告警 / 故障 |
| `docs/adr/` | 7 条不可逆决策 |
| `docs/evals/` | 50 条评测用例 + 口径 |
| `.scaffold/skills/` | 只读工程手册与技能（含中文索引） |
| `spikes/` | P0 前的三个验证脚本与结果 |

## 关键约束

- 文档用中文；代码、注释、commit message 用英文。
- 权限相关改动必须附越权测试；prompt / 模型 / 检索参数改动必须跑 eval。
- 不改 `.scaffold/skills/`；不动 `docs/SPEC.md` 的已确认决策，除非先讨论。
- 生产环境 `LOG_FULL_CONTENT=false`；开发期可开。
