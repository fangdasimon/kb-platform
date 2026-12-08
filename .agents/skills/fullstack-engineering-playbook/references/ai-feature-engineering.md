# AI 功能工程（通用）

> 本文件是核心 reference。任何 AI 功能都读它。
> RAG、问数等场景的领域细节由项目 SPEC/PLAN 定义；本文件只覆盖通用 AI 能力。

## 适用场景

- 接入大模型做问答、生成、摘要、分类
- 改 prompt、换模型、调温度/上下文
- 建 AI 评测集和回归门禁
- 控制 token 成本和延迟
- 处理 prompt 注入、PII、工具越权

## 六条原则

1. **Eval 先行。** 没有评测集的“感觉变好了”不算改进；改 prompt/模型前先跑基线。
2. **权限在检索/查询层，不在 prompt。** 不能靠“请只回答有权限的内容”隔离数据。
3. **模型是组件，不是架构。** 用网关抽象供应商，别把某家 SDK 散落全代码。
4. **先窄后宽。** 先做 10–20 个高频场景，再开放自由问法。
5. **成本是一等指标。** 每个功能都要有 token 预算和每用户配额。
6. **答案必须可核验。** 引用、SQL、置信度、拒答路径，至少有一个让用户判断真假。

## 模型网关

```ts
export interface LlmProvider {
  readonly id: string;
  chat(req: ChatRequest, opts: { signal: AbortSignal }): AsyncIterable<ChatChunk>;
  embed(texts: string[]): Promise<number[][]>;
}

@Injectable()
export class ModelGateway {
  constructor(
    private readonly primary: LlmProvider,
    private readonly fallback: LlmProvider,
    private readonly config: AiConfig,
  ) {}

  async *chat(req: ChatRequest): AsyncIterable<ChatChunk> {
    const budget = this.config.maxOutputTokens;
    try {
      yield* this.primary.chat({ ...req, maxTokens: budget }, { signal: AbortSignal.timeout(30_000) });
    } catch (err) {
      if (!this.isRetryable(err)) throw err;
      yield* this.fallback.chat({ ...req, maxTokens: budget }, { signal: AbortSignal.timeout(30_000) });
    }
  }
}
```

要求：

- 统一接口：chat（流式）、embed、rerank（可选）；业务代码不直接 import 厂商 SDK。
- 每个调用有超时、重试（仅幂等）、熔断；流式要能在客户端断开时取消上游。
- 记录模型、版本、token 数、延迟、错误类型；按功能/用户可聚合。
- 备用模型只用于“可用性”，不用于“悄悄降质”；降级要告知用户或记录。

## Prompt 管理

- Prompt 进仓库（`prompts/` 或代码常量），有 ID、版本号、变更记录。
- 不在数据库里手改生产 prompt；改 prompt 走代码评审 + eval。
- 结构化：系统指令、任务、输入模板、输出 schema、拒答规则分开。
- 输出尽量用 JSON schema/函数调用约束；不要让模型自由发挥解析格式。
- 每次上线记录：prompt 版本、模型版本、检索参数、eval 结果。

```ts
export const ANSWER_PROMPT = {
  id: 'answer',
  version: '3.2.0',
  system: '只根据给定资料回答；资料不足时明确说不知道。',
} as const;
```

## Eval

| 能力 | 指标 | 说明 |
|---|---|---|
| 检索 | recall@k、MRR | 正确内容是否在前 k 条（检索类功能用） |
| 回答 | faithfulness、answer relevance | 是否忠于资料、是否回答问题 |
| 引用 | citation precision / recall | 引用是否支撑答案 |
| 拒答 | refusal correctness | 该拒/不该拒 |
| 问数 | execution accuracy | 结果是否与期望一致（问数类功能用） |
| 体验 | p50/p95 延迟、首字延迟 | 分开统计 |

- 用例放 `docs/evals/cases.jsonl`，一条一个场景。
- 20–50 条起步：高频、边界、无答案、权限、注入。
- 每次改 prompt/模型/检索，先跑 eval；低于基线不允许上线。
- 期望值必须人工确认；不要让模型自己出题自己判卷。

## 成本与延迟

- 每功能设 `max_input_tokens` / `max_output_tokens`；上下文按预算裁剪。
- 每用户/部门日配额；超限降级到小模型或提示。
- 缓存：相同问题/相同检索结果可缓存；权限变化后失效。
- 模型路由：分类/改写用小模型，复杂推理用大模型。
- 流式输出降低首字延迟；长任务异步化 + 进度。
- 监控 token/请求、缓存命中率、每用户成本；设预算告警。

## 安全与护栏

- **Prompt 注入**：用户输入、检索文档、网页内容都是不可信输入；不能改变系统指令或工具权限。
- **工具权限**：模型能调用的工具按最小权限授权；危险操作（写库、发消息、执行命令）必须人工确认或禁用。
- **数据越权**：检索/查询前做 ACL；不靠模型自觉。
- **PII**：出站前脱敏；确认供应商不用于训练；日志不记录原文。
- **输出**：XSS/HTML 清洗；SQL/代码块标记；不让模型输出直接进 `innerHTML`。
- **审计**：谁问了什么、模型返回了什么摘要、调用了什么工具。

## 人工复核

| 场景 | 要求 |
|---|---|
| 涉及金额、合同、人事决定 | 必须人工确认后才可执行 |
| 生成的 SQL/代码要执行 | 展示给用户或管理员确认 |
| 低置信度/资料冲突 | 明确标注，不擅自裁决 |
| 对外发送消息 | 预览 + 确认 |
| 批量操作 | 二次确认 + 可撤销 |

## AI 功能完成定义

- [ ] 有 eval 基线，改 prompt/模型/检索前跑过
- [ ] 引用/来源可核验（如适用）
- [ ] 拒答路径有测试（该拒就拒，不该拒不拒）
- [ ] 越权/注入用例通过
- [ ] 成本/延迟在预算内，有配额
- [ ] 每次调用有审计记录

## 常见失败模式

| 症状 | 原因 | 纠正 |
|---|---|---|
| 答案看起来对但来源是错的 | 生成后没校验引用 | 引用必须来自上下文，做引用校验 |
| 换模型后效果骤降 | 没有 eval 基线 | 先建 eval，再换 |
| 账单突然翻倍 | 没有配额和缓存 | 限额、缓存、模型路由 |
| 用户输入能改变系统行为 | 没做注入防护 | 指令与数据分离、工具白名单 |
| 答错但没人知道 | 没有反馈入口 | 点赞/点踩 + 失败问题队列 |
| 降级悄悄发生 | fallback 不透明 | 记录降级并告知用户 |

## 验收

- [ ] 有 20–50 条 eval 用例，能一键跑，结果可比较
- [ ] prompt 有 ID/版本/变更记录；改 prompt 走 eval
- [ ] 模型网关有超时、重试、熔断、fallback
- [ ] 每用户/功能有 token 配额和成本告警
- [ ] 注入、PII、输出清洗有对应控制
- [ ] 每次 AI 调用有审计记录
- [ ] 危险工具禁用或人工确认
