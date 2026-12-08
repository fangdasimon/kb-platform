# 任务复审（Reviewer）

> 每个任务合并前由独立 reviewer subagent 执行。编码 agent 不得代替 reviewer 下结论，也不得在 reviewer 提出 Required/Critical 时直接合并。

## 1. 独立性

- **全新上下文**：reviewer 不读编码会话，不接收编码 agent 的解释或结论；只拿任务 ID、PR 号、base/head commit、验收标准。
- **只读**：不改文件、不 commit、不切分支、不 merge、不改 `docs/PLAN.md`；只通过 `gh pr comment` 写复审结论。
- **自己验证**：`pnpm verify`、任务专项命令、`gh pr checks` 都由 reviewer 自己跑；不采信编码 agent 的报告。
- **同模型也可以**：独立上下文优先；如果以后配置了不同模型，可以用不同模型减少盲区。

## 2. 输入（派单时提供）

```text
Task: T-005
PR: #5
Base: origin/main@<sha>
Head: <sha>
Acceptance: <任务行「自测点」原文>
Docs: docs/PLAN.md 任务行；docs/SPEC.md 相关章节；相关 ADR；docs/RUNBOOK.md（如涉及）
```

另附：编码 agent 改了哪些文件、跑了哪些命令（只作为线索，不能作为结论依据）。

## 3. 复审步骤

1. **对齐 ref**：`git status --short` 必须干净；`git rev-parse HEAD` 必须等于 PR head；diff 用 `git diff <base>...<head>`。
2. **读上下文**：任务行、SPEC 相关章节、PLAN §3.1 本阶段技能、相关 ADR/契约；确认没有改 SPEC 已冻结决策。
3. **先看测试**：测试是否覆盖行为而不是实现细节；是否有失败路径；逻辑改动是否值得做一次变异（改一个条件，测试应失败）。
4. **跑门禁**：
   - `pnpm verify`（format/lint/typecheck/unit/build/e2e）
   - 任务专项命令（例如 `pnpm migrate` 两遍、`pnpm test:storage`、curl 预签名 URL）
   - `gh pr checks <PR>`：`verify` 及该任务新增的 job 必须全绿
5. **五轴审查**：正确性、可读性、架构、安全、性能（见 `code-review-and-quality`）。
6. **项目专项门禁**：
   - **范围**：只改任务内文件；没有顺手重构、没有越界改 SPEC/PLAN/其他模块。
   - **权限**：涉及 ACL/鉴权时，正向 + 反向越权用例都要有；过滤必须下推，不能先取结果再过滤。
   - **AI**：prompt/模型/检索参数改动必须跑 `docs/evals/`，无回退；引用别名/拒答行为符合 SPEC §9。
   - **迁移**：空库迁移成功、重复执行幂等、向后兼容；schema 与 SPEC/ADR 一致；迁移文件可读。
   - **依赖**：新依赖有理由、license 兼容、`pnpm audit --prod --audit-level high` 无 high；优先复用既有栈。
   - **秘密**：diff/日志/测试/截图里没有 `.env`、App Secret、API Key、连接串密码。
   - **文档**：PLAN 状态、SPEC/ADR/RUNBOOK/README 在同一变更内同步；没有文档漂移。
7. **结论**：按下面的格式写；零问题也是有效结论，不要为了显得认真而编造问题。

## 4. 结论格式

```markdown
## Review: <task/PR title>

Ref: <head sha>
Verdict: APPROVE | CHANGES_REQUESTED | BLOCKED

### Findings
- [Critical] `path:line` — 问题与影响；必须怎么改
- [Required] `path:line` — 问题与影响；必须怎么改
- [Optional] `path:line` — 建议
- [Nit] `path:line` — 可不改

### Verification
- `pnpm verify` → exit 0
- `pnpm test:storage` → 1 passed
- `gh pr checks <PR>` → verify/db/storage pass

### Scope
- 变更文件：...
- 越界/缺失：无 / ...
```

- `Critical`：安全漏洞、数据丢失、权限泄漏、主路径不可用 → 阻塞合并。
- `Required`（无前缀）：必须修，修完才能合并。
- `Optional` / `Nit`：不阻塞；编码 agent 可自行决定。
- `APPROVE` 只能在没有 Critical/Required 且 CI 全绿时给出。
- `BLOCKED` 用于无法验证（缺环境、CI 红、需求矛盾）；写清缺什么、谁能解。

## 5. 返工与合并

- `CHANGES_REQUESTED`：编码 agent 在分支上修改并 push；**新的** reviewer subagent 复审（读之前的 PR comment 作为历史，不读编码会话）。
- 最多 3 轮；仍不通过 → 升级给用户，标 `阻塞` 并写清分歧点。
- `APPROVE` + CI 全绿 → 编码 agent `gh pr merge --squash --delete-branch`，任务改 `完成`。
- `main` 永不 force-push；reviewer 不合并、不改状态。

## 6. 阶段复审

阶段末（如 P0）由 reviewer 对阶段累积 diff 做一次只读复审；编码 agent 汇总阶段报告（任务/PR/CI/迁移/已知问题/eval），用户只在这个节点验收。
