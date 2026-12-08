# 生产运维底线（单人轻运维版）

> 本文件是 `fullstack-engineering-playbook` 的 reference。服务第一次上生产、接监控告警、准备发布/回滚/备份，或处理故障时读它。假定你一个人支撑一套内部系统，没有 24/7 值班团队。

## 适用场景

- 服务第一次上生产
- 接日志、错误追踪、告警、健康检查
- 准备发布、迁移、回滚
- 做备份恢复演练
- 处理线上故障

## 单人运维的五条原则

1. **托管优先。** 能用托管 Postgres/Redis/对象存储，就不要自己装。你的时间比机器贵。
2. **组件越少越好。** 一个应用、一个库、一个缓存、一个对象存储；每多一个组件，多一个凌晨三点的故障源。
3. **自动恢复优先于人工救火。** 健康检查 + 重启策略 + 队列重试，比 runbook 更可靠。
4. **告警必须可动作。** 收到告警后第一步做什么，必须写清楚；否则就是噪音。
5. **接受“非 24/7”。** 明确支持时段和严重级别，用降级和异步把“必须立刻处理”的场景减到最少。

## 生产底线

下面每一条都为真，才算可上线：

1. 配置启动时校验；密钥来自密钥管理；密钥没有默认值。
2. 结构化 JSON 日志，带 request ID、trace ID，不含 PII。
3. 错误追踪（Sentry 或等价）接入，带 release 标记。
4. 存活和就绪两类探针，语义不同。
5. 优雅停机：先摘流量、排空请求，再关连接池。
6. 每个出站调用有超时：HTTP、数据库、缓存、队列。
7. 只对幂等操作重试，指数退避 + 抖动，有上限。
8. 创建/支付类写操作带幂等键。
9. 登录和公共接口有限流。
10. 备份 + PITR 已开，并且**真的恢复过一次**。
11. 回滚 = 重新部署上一个镜像；迁移向后兼容。
12. 3–5 条可动作告警，发到团队 IM（Slack/飞书/企微）+ 手机。

## 选型：托管优先

以腾讯云为例，按你的合规和网络调整：

| 需求 | 默认选择 | 备注 |
|---|---|---|
| 应用运行 | CVM + Docker Compose | 单人最省心；已有 k8s 再用 TKE Serverless |
| 数据库 | TencentDB for PostgreSQL | 开 PITR；确认 pgvector 等扩展支持 |
| 缓存/队列 | TencentDB for Redis | BullMQ 够用；不要自建 Redis 集群 |
| 对象存储 | COS | 私有桶 + 服务端加密 + 预签名 URL |
| 日志 | CLS | 平台采集，别自建 ELK |
| 监控告警 | 云监控 + 团队 IM 机器人 | 3–5 条告警足够 |
| 错误追踪 | Sentry（SaaS 或自建） | 注意数据出境/脱敏 |
| CI/CD | GitHub Actions / 腾讯云 CODING | 构建一次，逐环境晋级 |

MinIO 只在“数据绝对不能出机房”时用；否则你是在给自己增加磁盘、副本、备份、升级四份工作。

## 容器与进程

```dockerfile
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN corepack enable && pnpm install --frozen-lockfile

FROM node:22-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN corepack enable && pnpm build

FROM node:22-alpine AS prod-deps
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN corepack enable && pnpm install --frozen-lockfile --prod

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
RUN apk add --no-cache dumb-init
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
USER node
EXPOSE 3000
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/main.js"]
```

- 多阶段、非 root、基础镜像锁版本、最终层不含开发依赖。
- `dumb-init` 作 PID 1，确保 `SIGTERM` 到达 Node。
- `NODE_OPTIONS=--max-old-space-size` 设为容器内存的约 75%。
- 生产按 digest 锁镜像，不用 `latest`。
- 镜像扫描（Trivy/Grype），高危阻断，例外有文档。

## 健康检查

| 探针 | 回答什么 | 检查什么 | 失败时 |
|---|---|---|---|
| `/health/live` | 进程活着吗 | 事件循环有响应 | 重启容器 |
| `/health/ready` | 能接流量吗 | 数据库可达、迁移已应用 | 从负载均衡摘除 |

```ts
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly db: PrismaHealthIndicator,
    private readonly prisma: PrismaService,
  ) {}

  @Public() @Get('live')
  live() { return { status: 'ok' }; }

  @Public() @Get('ready')
  ready() {
    return this.health.check([() => this.db.pingCheck('database', this.prisma)]);
  }
}
```

- 存活探针不检查依赖。数据库抖动导致所有实例重启，会把降级变成全面故障。
- 就绪探针只检查硬依赖；推荐、分析这类可选服务不能摘流。
- 停机开始时先把就绪切成失败，让流量先排空。

## 优雅停机

```ts
const app = await NestFactory.create(AppModule, { bufferLogs: true });
app.useLogger(app.get(Logger));
app.enableShutdownHooks();
await app.listen(process.env.PORT ?? 3000);
```

收到 `SIGTERM` 后：

```
1. 就绪探针返回 503
2. 停止接受新连接
3. 排空在途请求（限时，例如 20s）
4. 停止消费者，完成或 nack 当前任务
5. 关闭数据库池、Redis、HTTP agent
6. 退出 0
```

- 容器编排的终止宽限期要大于排空时间；有 `preStop` 就加 5 秒。
- 每个打开的客户端实现 `OnApplicationShutdown` / `OnModuleDestroy`。
- 长任务要能断点续跑或重新入队；消费者设计成幂等。

## 可观测性

**日志**：JSON 一行一个事件，输出 stdout。

```json
{ "level": "error", "time": "2026-01-01T00:00:00.000Z", "requestId": "req_01", "traceId": "4bf9...", "msg": "order.create failed", "err": { "type": "OrderConflict", "stack": "..." } }
```

- 字段：`level`、`time`、`msg`、`requestId`、`traceId`、`userId`（需要时哈希）、`route`、`status`、`durationMs`。
- 不记录令牌、密码、Authorization 头、完整 body、PII。在 logger 层统一脱敏。
- 在边界记日志：入站请求、出站调用、状态迁移、错误。

**追踪**：OpenTelemetry 自动埋点 HTTP、Nest、pg/Prisma、Redis、队列。传 `traceparent`。低比例头部采样 + 错误/慢请求尾部采样。

**指标**：接口用 RED（rate、errors、duration），资源用 USE。加业务指标（下单数、支付失败数），不要虚荣计数。

**告警只留 5 条**：

1. 健康检查连续失败 2 分钟
2. 5xx 比例 > 2% 持续 5 分钟
3. p95 超过约定阈值持续 10 分钟
4. 数据库连接数或存储 > 80%
5. 备份失败 / 队列积压 / token 超预算

每条链接一页 runbook：症状、先看什么、怎么止血、何时升级。

## 韧性

| 控制 | 规则 |
|---|---|
| 超时 | 每个客户端都有连接 + 读取超时；默认快速失败（2–5s） |
| 重试 | 只重试幂等操作；指数退避 + 抖动；最多 3 次；4xx 不重试 |
| 熔断 | 下游连续失败时，冷却窗口内快速失败 |
| 舱壁 | 按依赖隔离连接池/队列 |
| 限流 | 全局 + 按用户 + 登录/重置密码严格限流 |
| 背压 | 有界队列；满了返回 429/503，不无限增长 |
| 幂等 | 键 + 请求哈希 + 响应一起存；重复回放 |
| 死信 | 每个消费者队列都有 DLQ，并对深度告警 |

即发即忘的 Promise 是最常见的生产 bug：未处理 rejection 可能终止进程，日志里还看不见。永远 await、带日志 `.catch`，或入队。

## 安全基线

- `helmet` + 明确 CSP；CORS 白名单来自配置，不用带凭证的 `*`。
- 全局校验；请求体大小限制；只用参数化查询。
- 认证：短期 access token、可轮换 refresh token、argon2id/bcrypt、管理后台强制 MFA。
- 登出在服务端失效；有令牌吊销路径。
- 认证端点限流 + 锁定；错误文案统一，不暴露用户是否存在。
- 依赖：lockfile、Dependabot/Renovate、镜像扫描、SBOM。
- 仓库和 CI 都做密钥扫描；进过提交的密钥一律轮换。
- 每个凭证最小权限：数据库角色、COS 桶、队列、第三方 key。
- 审计：认证和特权操作记录谁、做了什么、何时、从哪来。
- 全链路 TLS；边缘 HSTS。

## 发布、迁移、回滚

- 构建一次，同一个镜像逐环境晋级；不重新构建。
- 迁移先于代码（扩展阶段）；发布期间代码兼容新旧 schema。
- 单人环境用“停旧起新”也可以，但要先摘流量、排空请求。
- 回滚 = 部署上一个镜像；前提是 schema 兼容。不要依赖降级迁移。
- 发布检查单：迁移已应用、配置 diff 已看、开关默认值已设、看板已开、回滚命令已知。
- 发布后观察 30 分钟：错误率、p95、饱和度、业务指标。

迁移安全：

```sql
SET lock_timeout = '3s';
SET statement_timeout = '30s';
```

大表加索引用 `CONCURRENTLY`（不能在事务里）；加 `NOT NULL` 先 `CHECK ... NOT VALID` 再 `VALIDATE`；不一步改列类型。

## 备份与恢复

- 托管 Postgres 开自动备份 + PITR；保留期匹配业务恢复需求。
- 每周一次逻辑备份到 COS；保留 4–8 周。
- **每季度做一次恢复演练**，记录耗时。没验证过的备份只是希望。
- 明确 RPO/RTO；把恢复步骤写进 runbook。
- 对象存储开版本控制或生命周期；删除是工作流：软删 → 宽限 → 硬删。

## 三个 runbook

每个一页，四段：症状、先看什么、怎么止血、何时升级。

1. **数据库连不上**：看连接数、慢查询、磁盘；必要时重启应用释放连接；仍不行切只读/降级。
2. **刚发的版本有问题**：先回滚镜像；确认迁移是否兼容；保留日志和现场。
3. **模型/第三方超时**：切备用模型或缓存；限流；对用户显示可理解的降级提示。

## 成本与容量

- 压测一次，知道单副本 QPS、连接数、队列吞吐、第三方配额。
- 保留 30–40% 余量；按饱和度扩缩容，不只看 CPU。
- 关注事件循环延迟和 GC 停顿，它们比 CPU 更早暴露问题。
- 缓存要有 TTL、失效策略、防击穿和命中率指标。
- 设预算告警；token 和对象存储是容易失控的两项。

## 红旗信号

- 生产代码有 `console.log`；日志没有 request ID；日志有 PII
- 存活/就绪不分；就绪检查可选依赖
- 不处理 `SIGTERM`；发布丢在途请求
- 出站调用没超时；重试没上限；没有 DLQ
- 带凭证的 `*` CORS；密钥进 git；镜像用 `latest`
- 每个副本启动时跑迁移
- 只对 CPU 告警；告警没链接 runbook
- 备份从未恢复过
- 无界队列或内存态任务

## 验收

- [ ] 缺配置/配置非法时启动失败；密钥来自密钥管理
- [ ] 日志是 JSON，带 request/trace ID，无 PII
- [ ] 错误追踪接入；指标覆盖 RED + USE
- [ ] 存活和就绪探针行为不同且正确
- [ ] `SIGTERM` 能排空并关闭连接池
- [ ] 每个出站调用有超时；重试有上限且幂等
- [ ] 回滚演练过；上一镜像能在当前 schema 上部署
- [ ] 至少成功恢复过一次备份
- [ ] 5 条告警能发到真实目的地，并链接 runbook
