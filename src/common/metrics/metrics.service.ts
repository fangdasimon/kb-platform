import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';

export interface HttpObservation {
  method: string;
  route: string;
  status: number;
  durationMs: number;
}

export interface QaStageTimings {
  searchMs: number | null;
  rerankMs: number | null;
  contextMs: number | null;
  generationMs: number | null;
}

const HTTP_DURATION_BUCKETS = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 30, 60];
const QA_STAGE_BUCKETS = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 40];
const FIRST_TOKEN_BUCKETS = [0.1, 0.25, 0.5, 1, 2, 3, 5, 10, 20];
const MODEL_DURATION_BUCKETS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 40, 60];

export type ModelEndpoint = 'chat' | 'embedding' | 'rerank';
export type ModelRequestResult = 'success' | 'error' | 'circuit_open';

/**
 * Per-process Prometheus registry. Labels are bounded: route templates and
 * fixed enums only, never request ids, union ids or raw URLs.
 */
export class MetricsService {
  readonly registry = new Registry();

  private readonly httpRequests: Counter<'method' | 'route' | 'status_class'>;
  private readonly httpDuration: Histogram<'method' | 'route' | 'status_class'>;
  private readonly httpInFlight: Gauge<string>;
  private readonly qaAnswers: Counter<'outcome'>;
  private readonly qaRetrieval: Counter<'result'>;
  private readonly qaFirstToken: Histogram<'channel'>;
  private readonly qaStages: Histogram<'stage'>;
  private readonly ingestDocuments: Counter<'status'>;
  private readonly rateLimited: Counter<'scope'>;
  private readonly modelRequests: Counter<'endpoint' | 'result'>;
  private readonly modelDuration: Histogram<'endpoint'>;
  private readonly modelRetries: Counter<'endpoint'>;
  private readonly modelFailures: Counter<'endpoint' | 'status'>;
  private readonly modelQueueWait: Histogram<'endpoint'>;
  private readonly modelInFlight: Gauge<'endpoint'>;
  private readonly retentionDeleted: Counter<'table'>;
  private readonly aclChanges: Counter<'result'>;
  private readonly aclReindex: Counter<'trigger' | 'result'>;

  constructor(service: string) {
    this.registry.setDefaultLabels({ service });
    collectDefaultMetrics({ register: this.registry, prefix: 'kb_' });

    this.httpRequests = new Counter({
      name: 'kb_http_requests_total',
      help: 'HTTP requests by method, route template and status class',
      labelNames: ['method', 'route', 'status_class'] as const,
      registers: [this.registry],
    });
    this.httpDuration = new Histogram({
      name: 'kb_http_request_duration_seconds',
      help: 'HTTP request duration in seconds',
      labelNames: ['method', 'route', 'status_class'] as const,
      buckets: HTTP_DURATION_BUCKETS,
      registers: [this.registry],
    });
    this.httpInFlight = new Gauge({
      name: 'kb_http_requests_in_flight',
      help: 'HTTP requests currently being served',
      registers: [this.registry],
    });
    this.qaAnswers = new Counter({
      name: 'kb_qa_answers_total',
      help: 'Q&A outcomes: answered, no_answer, permission_denied, non_retrieval, inactive',
      labelNames: ['outcome'] as const,
      registers: [this.registry],
    });
    this.qaRetrieval = new Counter({
      name: 'kb_qa_retrieval_total',
      help: 'Scoped retrieval result: hit when at least one candidate was found',
      labelNames: ['result'] as const,
      registers: [this.registry],
    });
    this.qaFirstToken = new Histogram({
      name: 'kb_qa_first_token_seconds',
      help: 'Time from question accepted to first answer token',
      labelNames: ['channel'] as const,
      buckets: FIRST_TOKEN_BUCKETS,
      registers: [this.registry],
    });
    this.qaStages = new Histogram({
      name: 'kb_qa_stage_duration_seconds',
      help: 'Q&A latency split by stage: search, rerank, context, generation',
      labelNames: ['stage'] as const,
      buckets: QA_STAGE_BUCKETS,
      registers: [this.registry],
    });
    this.ingestDocuments = new Counter({
      name: 'kb_ingest_documents_total',
      help: 'Document ingest outcomes',
      labelNames: ['status'] as const,
      registers: [this.registry],
    });
    this.rateLimited = new Counter({
      name: 'kb_rate_limited_total',
      help: 'Rejected requests by rate-limit scope',
      labelNames: ['scope'] as const,
      registers: [this.registry],
    });
    this.modelRequests = new Counter({
      name: 'kb_model_requests_total',
      help: 'Model gateway requests by endpoint and result',
      labelNames: ['endpoint', 'result'] as const,
      registers: [this.registry],
    });
    this.modelDuration = new Histogram({
      name: 'kb_model_request_duration_seconds',
      help: 'Model gateway request duration including retries',
      labelNames: ['endpoint'] as const,
      buckets: MODEL_DURATION_BUCKETS,
      registers: [this.registry],
    });
    this.modelRetries = new Counter({
      name: 'kb_model_retries_total',
      help: 'Model gateway retries by endpoint',
      labelNames: ['endpoint'] as const,
      registers: [this.registry],
    });
    this.modelFailures = new Counter({
      name: 'kb_model_failures_total',
      help: 'Terminal model failures by endpoint and reason/status',
      labelNames: ['endpoint', 'status'] as const,
      registers: [this.registry],
    });
    this.modelQueueWait = new Histogram({
      name: 'kb_model_queue_wait_seconds',
      help: 'Time spent waiting for a model concurrency slot',
      labelNames: ['endpoint'] as const,
      buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 30],
      registers: [this.registry],
    });
    this.modelInFlight = new Gauge({
      name: 'kb_model_in_flight',
      help: 'Model gateway calls currently in flight by endpoint',
      labelNames: ['endpoint'] as const,
      registers: [this.registry],
    });
    this.retentionDeleted = new Counter({
      name: 'kb_retention_deleted_total',
      help: 'Rows deleted by the retention cleanup job',
      labelNames: ['table'] as const,
      registers: [this.registry],
    });
    this.aclChanges = new Counter({
      name: 'kb_acl_changes_total',
      help: 'Document-level ACL updates by result',
      labelNames: ['result'] as const,
      registers: [this.registry],
    });
    this.aclReindex = new Counter({
      name: 'kb_acl_reindex_total',
      help: 'Document ACL reindex runs by trigger and result',
      labelNames: ['trigger', 'result'] as const,
      registers: [this.registry],
    });
  }

  get contentType(): string {
    return this.registry.contentType;
  }

  render(): Promise<string> {
    return this.registry.metrics();
  }

  observeHttp(input: HttpObservation): void {
    const statusClass = `${Math.floor(input.status / 100)}xx`;
    const labels = { method: input.method, route: input.route, status_class: statusClass };
    this.httpRequests.inc(labels);
    this.httpDuration.observe(labels, input.durationMs / 1_000);
  }

  /** Returns an idempotent decrement so finish+close cannot go negative. */
  trackInFlight(): () => void {
    this.httpInFlight.inc();
    let done = false;
    return () => {
      if (!done) {
        done = true;
        this.httpInFlight.dec();
      }
    };
  }

  recordQaAnswer(outcome: string): void {
    this.qaAnswers.inc({ outcome });
  }

  recordRetrieval(hit: boolean): void {
    this.qaRetrieval.inc({ result: hit ? 'hit' : 'miss' });
  }

  recordFirstToken(channel: string, durationMs: number): void {
    this.qaFirstToken.observe({ channel }, durationMs / 1_000);
  }

  recordQaStages(timings: QaStageTimings): void {
    const stages: Array<[string, number | null]> = [
      ['search', timings.searchMs],
      ['rerank', timings.rerankMs],
      ['context', timings.contextMs],
      ['generation', timings.generationMs],
    ];
    for (const [stage, durationMs] of stages) {
      if (durationMs !== null) {
        this.qaStages.observe({ stage }, durationMs / 1_000);
      }
    }
  }

  recordIngest(status: 'completed' | 'failed'): void {
    this.ingestDocuments.inc({ status });
  }

  recordAclChange(result: 'updated' | 'denied'): void {
    this.aclChanges.inc({ result });
  }

  recordAclReindex(trigger: 'ingest' | 'ingest_failed' | 'command', result: 'ok' | 'error'): void {
    this.aclReindex.inc({ trigger, result });
  }

  recordRateLimited(scope: string): void {
    this.rateLimited.inc({ scope });
  }

  recordModelRequest(
    endpoint: ModelEndpoint,
    result: ModelRequestResult,
    durationMs: number,
  ): void {
    this.modelRequests.inc({ endpoint, result });
    this.modelDuration.observe({ endpoint }, durationMs / 1_000);
  }

  recordModelRetry(endpoint: ModelEndpoint): void {
    this.modelRetries.inc({ endpoint });
  }

  recordModelFailure(endpoint: ModelEndpoint, status: string): void {
    this.modelFailures.inc({ endpoint, status });
  }

  recordModelQueueWait(endpoint: ModelEndpoint, durationMs: number): void {
    this.modelQueueWait.observe({ endpoint }, durationMs / 1_000);
  }

  incModelInFlight(endpoint: ModelEndpoint): void {
    this.modelInFlight.inc({ endpoint });
  }

  decModelInFlight(endpoint: ModelEndpoint): void {
    this.modelInFlight.dec({ endpoint });
  }

  recordRetentionDeleted(table: 'audit_logs' | 'messages' | 'conversations', count: number): void {
    this.retentionDeleted.inc({ table }, count);
  }
}
