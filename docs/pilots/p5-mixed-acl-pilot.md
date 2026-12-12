# P5 混合权限库试点报告（T-048）

> 状态：**本地灰度已启用，Day-0 审计 0 泄漏；7 天观察进行中**（本地演示库，每日 09:00，Day 1~7 记录待补）。生产环境仍需另行确认。
> 日期：2026-12-12 ｜ 代码基线：`main`（T-045/T-046/T-047 已合并）+ T-048 工作分支 ｜ 环境：本地 Docker Compose（非生产）。

## 1. 试点范围

| 项 | 值 |
|---|---|
| 知识库 | 演示知识库 `00000000-0000-4000-8000-0000000000b1`（104 篇，classification 1） |
| 原 ACL | `演示部门（含子部门）` = `25549dc4-c2ee-4538-b66b-9035258afb69` |
| 例外 1 | `policy-01.md`（`27623c3a-0f20-4258-99a9-47d92b081c67`）→ `研发部（含子部门）` = `2de8e2e6-c157-4efe-b70e-33a7cf3fa198` |
| 例外 2 | `policy-02.md`（`1165944b-e2fd-4d92-ab3d-51aa96668b19`）→ `人力资源部（含子部门）` = `73930a83-d6fd-4f8c-89f3-48adfe7ca789` |
| 管理入口 | `PATCH /admin/documents/:id/acl`（T-045）；操作者：演示平台管理员员工 `00000000-0000-4000-8000-0000000000c2` |
| 目的 | 同一个库内两篇文档对不同部门可见，验证文档级 ACL 例外、同步生效与审计/指标 |

选择演示库而非评测库：避免把评测 persona/fixture 当业务数据；演示库是本地业务形态数据，适合做灰度样本。

## 2. 灰度配置与 Day-0 证据

### 2.1 配置

```bash
curl -X PATCH http://localhost:3000/admin/documents/27623c3a-0f20-4258-99a9-47d92b081c67/acl \
  -H 'content-type: application/json' -H 'x-union-id: <platform-admin>' \
  -d '{"aclGroupIds":["2de8e2e6-c157-4efe-b70e-33a7cf3fa198"]}'
# policy-02 同理，改为 73930a83-d6fd-4f8c-89f3-48adfe7ca789
```

- 两次 PATCH 均返回 200，`aclGroupIds` 为新组，`kbEffectiveAclGroupIds` 仍为库默认（用于回滚对照）。
- 普通员工（`mock-001`）调用同一接口返回 **403**；审计写入 `document.acl.update` + `reason=FORBIDDEN`。

### 2.2 审计与可观测

| 证据 | 结果 |
|---|---|
| `audit_logs` | `document.acl.update` allowed ×2、denied ×1（FORBIDDEN） |
| 指标 `kb_acl_changes_total` | `updated=2`、`denied=1`（API 进程） |
| 日志 `event=document_acl_updated` | 2 条，含 documentId/kbId/actorId/groupCount，无 union_id |
| 检索生效 | PATCH 返回后立即按新组过滤，无需重解析/重 embedding |

### 2.3 全量泄漏审计（Day-0）

```bash
pnpm acl:pilot:audit -- --kb 00000000-0000-4000-8000-0000000000b1 \
  --out docs/pilots/runs/2026-12-12-day0.json
```

| 项 | 结果 |
|---|---|
| 员工 | 46 名 active 员工（39 `hr-mock` + 1 `demo` + 6 `eval`；本地库现状） |
| 文档 | 104 篇 |
| 判定 + 父块检查 | 4,784 + 4,784（逐员工逐文档） |
| 检索结果检查 | vector 320 / keyword 264 / hybrid 320 |
| **泄漏** | **0** |
| 告警/错误 | 0 / 0 |
| 耗时 | 约 42s（复跑 41.7s；含 92 次 query embedding：vector 与 hybrid 各一次/员工，无缓存） |

定向可见性（`--union-id ... --details --skip-vector`）：

| 员工 employeeId（不记录 union_id/姓名） | 部门 | 可见文档 |
|---|---|---|
| `40e32aef-…` | 研发部 | `policy-01.md` |
| `63b40c67-…` | 人力资源部 | `policy-02.md` |
| `fd212802-…` | 采购部 | 无 |

完整报告：`docs/pilots/runs/2026-12-12-day0.json`、`docs/pilots/runs/2026-12-12-targeted.json`（均含 `generatedAt`、`employeesTotal`、`truncated`）。

## 3. 7 天观察协议

**执行环境**：本地演示库（2026-12-12 用户确认）。每日 09:00 由宿主机 ZCode 自动化任务执行（非仓库内 cron）；检查命令 `ls docs/pilots/runs/*-observation.json`。生产试点仍需用户指定 1 个真实混合权限库与观察负责人。

每日（建议固定时间）执行：

```bash
pnpm acl:pilot:audit -- --kb <pilot-kb> \
  --out docs/pilots/runs/<YYYY-MM-DD>.json
```

判定：

- 退出码 0、`leaks=0`、`errors=0` 为通过；任一非 0 立即停止灰度并回滚。
- 同时检查：`kb_acl_changes_total`、`kb_acl_reindex_total`、`kb_qa_answers_total{outcome="permission_denied"}`、`audit_logs` 中 `document.acl.*` 的 denied、Grafana P4 面板无异常。
- 每周复核：新增例外是否都有业务理由与审批人；`pnpm acl:reindex -- --kb <pilot-kb>` 输出行数是否稳定（预期 0 漂移或仅本次变更行）。

| Day | 日期 | 审计结果（leaks/errors） | 异常/处理 | 执行人 |
|---|---|---|---|---|
| 0 | 2026-12-12 | 0 / 0 | 无 | ZCode（本地） |
| 1 | 2026-12-13（计划 09:00） | 待执行 | — | ZCode（本地） |
| 2 | 2026-12-14（计划 09:00） | 待执行 | — | ZCode（本地） |
| 3 | 2026-12-15（计划 09:00） | 待执行 | — | ZCode（本地） |
| 4 | 2026-12-16（计划 09:00） | 待执行 | — | ZCode（本地） |
| 5 | 2026-12-17（计划 09:00） | 待执行 | — | ZCode（本地） |
| 6 | 2026-12-18（计划 09:00） | 待执行 | — | ZCode（本地） |
| 7 | 2026-12-19（计划 09:00） | 待执行 | — | ZCode（本地） |

## 4. 回滚

```bash
# 恢复为库默认 ACL（演示部门含子部门）
curl -X PATCH http://localhost:3000/admin/documents/<doc>/acl \
  -H 'content-type: application/json' -H 'x-union-id: <platform-admin>' \
  -d '{"aclGroupIds":["25549dc4-c2ee-4538-b66b-9035258afb69"]}'

# 修复任何 ACL 副本漂移
pnpm acl:reindex -- --kb 00000000-0000-4000-8000-0000000000b1
```

文档级 ACL 只影响被覆盖的文档，KB 默认与其它文档不变；回滚不需要迁移或重启。

## 5. 局限与未决

- 7 天观察未完成：本地 Day-0 通过不等于生产结论；生产试点 KB、观察负责人、告警接收人需用户确认。
- 本地审计只覆盖检索/父块路径与返回结果，不校验模型生成内容；P3 的拒答/越权用例与 T-047 矩阵覆盖判定侧。
- 审计默认查询词 `制度`；每日可换业务高频词扩大覆盖，但泄漏判定与查询词无关（只看返回结果是否越权）。
- 产线试点需再次确认：`LOG_FULL_CONTENT=false`、`/metrics` 不公网暴露、管理员组名单最小化。

## 6. 结论

- 文档级 ACL 在本地演示库完成灰度：同库两篇文档分别对研发部/人力资源部可见，46 名员工全量审计 **0 泄漏**。
- T-048 验收（观察 1 周无泄漏）**尚未完成**：本地 7 天日检已启动（每日 09:00），Day 1~7 记录待补；生产观察需另行确认。
