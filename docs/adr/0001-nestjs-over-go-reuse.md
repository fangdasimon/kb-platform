# ADR-001: 后端选 NestJS，复用 WeKnora 的算法而非 Go 代码

## 状态

Accepted

## 日期

2026-12-07

## 背景

- 需要一个企业知识库后端：入库、检索、问答、权限、飞书接入。
- 参考实现 WeKnora（MIT）是 Go，核心算法（分块、混合检索、RRF、重排、引用）质量较高。
- 开发者只有一人，熟悉 NestJS，不熟悉 Go；全部代码在 WeKnora 的 `internal/` 下，Go 语言禁止外部模块 import。
- 约束：6~8 周出 Demo；后续要长期维护。

## 决策

后端使用 **NestJS 11 + TypeScript strict**；WeKnora 作为**参考实现**，按算法逻辑移植，不复制 Go 代码。仅 `docreader` 以黑盒服务形式复用。

## 备选方案

### A. Fork WeKnora，改造成自己的产品

- 优点：起步最快，解析/检索/引用都是现成的。
- 缺点：`internal/` 无法跨模块引用，只能整仓 fork；要跟随上游 rebase；要读懂并裁剪 12 万行 service 代码；遇到问题只能用不熟悉的语言调试。
- 否决原因：单人维护成本过高，且 v1 只需要其中约 20% 的能力。

### B. Go sidecar + NestJS 主服务

- 优点：能直接复用 Go 检索层，NestJS 写业务。
- 缺点：两套运行时、两套部署、两套排障、跨语言调试；对单人项目是净负担。
- 否决原因：复杂度换来的收益不足以抵消。

### C. 纯 NestJS（选定）

- 优点：技术栈统一；Guard 天然适合 ACL；BullMQ/SSE/Prisma 生态成熟；遇到问题能自己 debug；AI 辅助移植效率高。
- 缺点：chunker 需要移植（约 1.2k 行 TS）；无法直接吃上游 bugfix。
- 接受原因：移植是一次性成本，长期维护成本最低。

## 后果

- 正面：所有业务代码可读、可改；权限与渠道实现比 Go 更直接；部署只有一个应用镜像 + 一个 Python sidecar。
- 负面/代价：chunker 移植约 2~3 周；WeKnora 的后续改进需要人工判断是否移植。
- 需要跟进：T-012~T-015 的 chunker 移植必须有 golden tests，防止移植走样。
- 重新评估触发条件：移植耗时超过 3 周，或检索性能无法满足 SPEC §5。

## 参考

- SPEC §7.1；PLAN T-012~T-015
- ADR-002（docreader 黑盒）
