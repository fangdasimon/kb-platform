# NestJS 架构与编码规范

> 本文件是 `fullstack-engineering-playbook` 的 reference。写 NestJS 模块、控制器、Service、Guard、Interceptor、错误处理、配置或测试时读它。不要一次读完四份 reference。

## 适用场景

- 新建 NestJS 服务或功能模块
- 新增控制器、Provider、守卫、拦截器、管道、异常过滤器
- 判断逻辑该放哪一层，或模块之间怎么依赖
- 审查 NestJS 代码的结构问题
- 为团队制定项目级约定

## 不可协商项

1. **按功能模块划分，不按层分目录。** 一个限界上下文一个模块，不要顶层 `controllers/`、`services/`、`entities/` 大杂烩。
2. **控制器保持薄。** 校验入参、委派、映射输出；不放业务逻辑，不碰 ORM，不用 `try/catch` 当控制流。
3. **业务逻辑在 service（或用例），持久化在 repository。** 有端口可用时，service 不直接依赖 `PrismaClient`。
4. **所有输入必须校验。** 全局 `ValidationPipe` 开启 `whitelist` 和 `forbidNonWhitelisted`。
5. **绝不返回实体。** 映射成响应 DTO，避免泄漏表结构、懒加载关系和敏感字段。
6. **一套错误策略。** 领域错误统一映射为 HTTP；一套响应信封；5xx 不泄漏内部信息。
7. **配置启动时校验。** 类型化访问；不散落 `process.env`；密钥不允许默认值。
8. **禁止 `forwardRef`。** 循环依赖是设计问题，抽公共模块或用事件。
9. **默认单例作用域。** request scope 会沿注入链向上传染，只有实测需要才用。
10. **公共方法显式返回类型。** 禁用 `any`；边界用 `unknown` 并立即收窄。

## 项目结构

```
src/
  main.ts
  app.module.ts
  config/                  # env schema、类型化配置、启动校验
  common/                  # filters、guards、interceptors、pipes、decorators
  infrastructure/          # prisma、cache、queue、mail、storage 适配器
  modules/
    orders/
      orders.module.ts
      orders.controller.ts
      orders.service.ts
      dto/
        create-order.dto.ts
        order-response.dto.ts
      domain/
        order.ts            # 实体/聚合，不依赖框架
        order.errors.ts
      ports/
        order.repository.ts # 接口 + DI 令牌
      adapters/
        prisma-order.repository.ts
      orders.service.spec.ts
      orders.e2e-spec.ts
```

规则：

- 模块只导出 **service（公共 API）**，不导出 repository 或 entity。
- 其他模块 import 模块、调用 service，不直接操作对方的表。
- `common/` 只放框架管道代码，不含领域知识。
- `infrastructure/` 可以依赖 domain；domain 不依赖 Nest 或 Prisma。

## 请求生命周期：逻辑放对位置

顺序：middleware → guards → interceptors（前）→ pipes → handler → interceptors（后）→ exception filter。

| 阶段 | 用来做 | 不要用来做 |
|---|---|---|
| Middleware | request ID、原始 body、CORS、压缩 | 鉴权决策、数据库访问 |
| Guard | 认证、授权、功能开关 | 加载被授权的资源 |
| Interceptor | 响应映射、耗时、超时、缓存 | 校验、业务规则 |
| Pipe | 校验、解析、转换 | 持久化 |
| Controller / Service | 编排与业务逻辑 | HTTP 响应塑形 |
| Exception filter | 错误翻译、日志、信封 | 重试、控制流 |

## 模块骨架

```ts
@Module({
  imports: [PrismaModule],
  controllers: [OrdersController],
  providers: [
    OrdersService,
    { provide: ORDER_REPOSITORY, useClass: PrismaOrderRepository },
  ],
  exports: [OrdersService], // 只导出公共 API
})
export class OrdersModule {}
```

```ts
export const ORDER_REPOSITORY = Symbol('ORDER_REPOSITORY');

export interface OrderRepository {
  findById(id: OrderId, tx?: Tx): Promise<Order | null>;
  save(order: Order, tx?: Tx): Promise<void>;
}
```

用 `Symbol` 令牌，让接口而不是类成为契约。这是 service 能脱离数据库做单元测试的前提。

## 控制器

```ts
@Controller({ path: 'orders', version: '1' })
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  @ApiCreatedResponse({ type: OrderResponseDto })
  async create(
    @Body() dto: CreateOrderDto,
    @CurrentUser() user: AuthUser,
  ): Promise<OrderResponseDto> {
    const order = await this.orders.create(dto, user);
    return OrderResponseDto.from(order);
  }

  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return OrderResponseDto.from(await this.orders.getForUser(id, user));
  }
}
```

- 每个路径参数上 `ParseUUIDPipe` / `ParseIntPipe`。ID 不是可信字符串。
- 传操作者，不只传 ID；授权需要身份。
- 不用 `res.json()`，除非流式输出。返回值，让拦截器塑形。
- 一个资源一个控制器；超过约 150 行按子资源拆。

## Service 与事务

```ts
@Injectable()
export class OrdersService {
  constructor(
    @Inject(ORDER_REPOSITORY) private readonly repo: OrderRepository,
    private readonly uow: UnitOfWork,
  ) {}

  async create(input: CreateOrderDto, actor: AuthUser): Promise<Order> {
    const order = Order.create({ ...input, customerId: actor.id });
    await this.uow.run((tx) => this.repo.save(order, tx));
    return order;
  }
}
```

```ts
@Injectable()
export class PrismaUnitOfWork implements UnitOfWork {
  constructor(private readonly prisma: PrismaService) {}

  run<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn, {
      timeout: 5_000,
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    });
  }
}
```

显式传事务客户端。基于 AsyncLocalStorage 的隐式事务在大代码库里可以接受，但会隐藏边界；中小规模下显式更好。

事务里不发 HTTP、不发队列消息、不做文件 I/O。提交后再发事件；不能丢的走 outbox。事务控制在几百毫秒以内。

## DTO 与校验

```ts
app.useGlobalPipes(
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    transformOptions: { enableImplicitConversion: false },
  }),
);
```

```ts
export class CreateOrderDto {
  @ApiProperty({ example: '7f1c...' })
  @IsUUID()
  customerId!: string;

  @ApiProperty({ type: [OrderLineDto] })
  @ValidateNested({ each: true })
  @Type(() => OrderLineDto)
  @ArrayMinSize(1)
  lines!: OrderLineDto[];
}

export class OrderResponseDto {
  static from(order: Order): OrderResponseDto {
    // 显式映射，不展开实体，避免意外字段泄漏
  }
}
```

- 请求 DTO 和响应 DTO 是两个类，绝不复用实体。
- `enableImplicitConversion: false` 强制显式 `@Type`/`@Transform`；静默转换是 `"1"` 变 `true` 的来源。
- OpenAPI 装饰器写在 DTO 上；开启 `@nestjs/swagger` CLI 插件保持同步。

## 错误

```ts
export abstract class DomainError extends Error {
  abstract readonly code: string;
  abstract readonly httpStatus: number;
}

export class OrderNotFound extends DomainError {
  readonly code = 'ORDER_NOT_FOUND';
  readonly httpStatus = 404;
}
```

```ts
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(private readonly logger: PinoLogger) {}

  catch(err: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request & { id?: string }>();
    const res = ctx.getResponse<Response>();
    const mapped = toHttpError(err); // DomainError → status/code；HttpException → 原样；其余 → 500

    if (mapped.httpStatus >= 500) {
      this.logger.error({ err, requestId: req.id }, 'unhandled exception');
    }
    res.status(mapped.httpStatus).json({
      error: {
        code: mapped.code,
        message: mapped.httpStatus >= 500 ? 'Internal server error' : mapped.message,
        details: mapped.details,
        requestId: req.id,
      },
    });
  }
}
```

- service 抛领域错误，过滤器统一翻译一次。不要在领域深处 `throw new HttpException`。
- 5xx 记堆栈和 request ID；4xx 用 `warn` 或不记。绝不记录密钥、令牌、完整 body。
- 不原样捕获再抛出（毁堆栈），不吞异常。

## 配置

```ts
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().url(),
  JWT_SECRET: z.string().min(32),
});
export type Env = z.infer<typeof envSchema>;
```

```ts
ConfigModule.forRoot({
  isGlobal: true, // 唯一可以接受的 @Global
  cache: true,
  validate: (raw) => envSchema.parse(raw),
});
```

- `ConfigModule` 全局化可以，功能模块上的 `@Global()` 不行。
- 通过类型化包装器访问，不直接 `process.env.X`。
- `.env.example` 提交且完整；`.env` 不提交；生产值来自密钥管理。
- 启动即校验，失败即崩。缺密钥让容器起不来，而不是变成凌晨的 500。

## 认证与授权

```ts
@Public() // 全局守卫读取的元数据
@Post('login')
login(@Body() dto: LoginDto) { ... }
```

- 一个全局 `JwtAuthGuard`，用 `@Public()` 显式放行；不要反过来按需挂守卫。
- 授权是认证之后的独立检查：`@RequirePermission('order:read')`。
- **对象级授权是强制项。** `GET /orders/:id` 必须验证该行属于当前用户/租户。
- 能从令牌推导的 `userId` / `tenantId`，绝不从请求体接收。

## 跨模块通信

| 需求 | 用 | 避免 |
|---|---|---|
| 同步读取其他模块数据 | import 模块，调用导出的 service | import 对方 repository/entity |
| 状态变更后的副作用 | 领域事件 + `@nestjs/event-emitter` | 直接调用导致耦合 |
| 不能丢的跨服务事件 | outbox 表 + relay/队列 | 即发即忘的 `emit()` |
| 后台任务 | BullMQ（`@nestjs/bullmq`），带重试和 DLQ | `setTimeout`、不 await 的 Promise |

`emit()` 是即发即忘，监听器失败不可见。调用方需要知道结果时用 `emitAsync()`；正确性重要时用 outbox。

## 测试

| 层级 | 真实的东西 | 模拟的东西 | 速度 |
|---|---|---|---|
| 单元 | 领域对象、纯函数 | 所有端口 | 毫秒 |
| Service | service + 内存 fake | repository、时钟、队列 | 毫秒 |
| 集成 | 真 Postgres（testcontainers） | 外部 HTTP | 秒 |
| E2E | 完整 `AppModule`、真库、HTTP | 第三方 API | 几十秒 |

```ts
const pg = await new PostgreSqlContainer('postgres:17-alpine').start();
// 对 pg.getConnectionUri() 跑真实迁移，再 Test.createTestingModule
```

- 模拟端口，不模拟 ORM。mock `prisma.order.findMany` 等于没测。
- 每个 bug 修复配一个回归测试：修复前必须失败。
- 集成测试不 mock 数据库；schema、约束、SQL 正是要验证的东西。

## 命名

| 产物 | 约定 |
|---|---|
| 文件 | `kebab-case` + 角色后缀：`orders.service.ts` |
| 类 | `PascalCase` + 角色后缀：`...Controller`、`...Service` |
| 接口/端口 | `PascalCase`，不加 `I` 前缀 |
| DI 令牌 | `SCREAMING_SNAKE` 的 `Symbol` |
| 方法 | 动词开头，不用 `handle`/`process`/`do` |
| 布尔值 | `is/has/can/should` 前缀 |

ESLint + Prettier 在 CI 强制执行；`no-explicit-any: error`；`consistent-type-imports`；import 排序。格式由工具裁决，不进评审。

## 常见自我合理化

| 说法 | 现实 |
|---|---|
| “控制器小，顺手查一下库” | 查询逻辑不可测，且默认绕过授权。 |
| “`@Global()` 更省事” | 隐藏依赖图，测试要拉起整个应用。 |
| “`forwardRef` 能解决循环” | 它只是把循环藏起来。 |
| “前端已经校验了” | 前端只是建议，边界在被校验前都是敌对的。 |
| “返回实体没问题” | 新增一列就泄漏。 |
| “request scope 方便拿当前用户” | 污染整条注入链，传操作者或用 ALS。 |

## 红旗信号

- 控制器超过约 150 行，或 import 了 Prisma/TypeORM
- 配置/基础设施之外出现 `@Global()`；任何 `forwardRef`
- `any`、对请求数据用非空断言、对 DTO 用 `as` 强转
- 业务规则写在守卫、拦截器或管道里
- 配置之外读 `process.env`
- 每个接口错误形状不同；响应里有堆栈
- 模块导出了 repository
- 非测试环境 `synchronize: true`

## 验收

- [ ] `nest build` 和 `tsc --noEmit` 在 `strict` 下无错
- [ ] 每个路由有校验、文档化 DTO、声明式响应类型
- [ ] 每个带 ID 的路由做了对象级授权
- [ ] 无 `any`、无 `forwardRef`、无多余 `@Global()`
- [ ] 单元测试覆盖 service；集成测试连真 Postgres
- [ ] 缺 env 或 env 非法时启动失败
- [ ] 全局前缀 + URI 版本化；非生产可访问 Swagger
