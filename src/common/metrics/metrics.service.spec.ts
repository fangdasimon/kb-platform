import { describe, expect, it } from 'vitest';

import { MetricsService } from './metrics.service';

describe('MetricsService', () => {
  it('records HTTP golden signals with bounded labels', async () => {
    const metrics = new MetricsService('kb-test');

    metrics.observeHttp({ method: 'GET', route: '/health', status: 200, durationMs: 12 });
    metrics.observeHttp({ method: 'GET', route: '/health', status: 503, durationMs: 2_500 });

    const text = await metrics.render();
    expect(text).toMatch(
      /kb_http_requests_total\{[^}]*method="GET"[^}]*route="\/health"[^}]*status_class="2xx"[^}]*\} 1/,
    );
    expect(text).toMatch(
      /kb_http_requests_total\{[^}]*method="GET"[^}]*route="\/health"[^}]*status_class="5xx"[^}]*\} 1/,
    );
    expect(text).toContain('kb_http_request_duration_seconds_bucket');
    expect(text).not.toContain('requestId');
    expect(text).not.toContain('unionId');
  });

  it('tracks in-flight requests', async () => {
    const metrics = new MetricsService('kb-test');

    const done = metrics.trackInFlight();
    expect(await metrics.render()).toMatch(/kb_http_requests_in_flight\{[^}]*\} 1/);
    done();
    expect(await metrics.render()).toMatch(/kb_http_requests_in_flight\{[^}]*\} 0/);
  });

  it('records QA business signals and stage timings', async () => {
    const metrics = new MetricsService('kb-test');

    metrics.recordQaAnswer('answered');
    metrics.recordQaAnswer('no_answer');
    metrics.recordRetrieval(true);
    metrics.recordRetrieval(false);
    metrics.recordFirstToken('web', 420);
    metrics.recordQaStages({
      searchMs: 40,
      rerankMs: 120,
      contextMs: 8,
      generationMs: null,
    });

    const text = await metrics.render();
    expect(text).toMatch(/kb_qa_answers_total\{[^}]*outcome="answered"[^}]*\} 1/);
    expect(text).toMatch(/kb_qa_answers_total\{[^}]*outcome="no_answer"[^}]*\} 1/);
    expect(text).toMatch(/kb_qa_retrieval_total\{[^}]*result="hit"[^}]*\} 1/);
    expect(text).toMatch(/kb_qa_retrieval_total\{[^}]*result="miss"[^}]*\} 1/);
    expect(text).toContain('kb_qa_first_token_seconds_bucket');
    expect(text).toMatch(/kb_qa_stage_duration_seconds_count\{[^}]*stage="search"[^}]*\} 1/);
    expect(text).toMatch(/kb_qa_stage_duration_seconds_count\{[^}]*stage="rerank"[^}]*\} 1/);
    // A null stage is skipped instead of observed as zero.
    expect(text).not.toMatch(/kb_qa_stage_duration_seconds_count\{[^}]*stage="generation"/);
  });

  it('records ingest outcomes and rate limiting', async () => {
    const metrics = new MetricsService('kb-worker');

    metrics.recordIngest('completed');
    metrics.recordIngest('failed');
    metrics.recordRateLimited('identity');

    const text = await metrics.render();
    expect(text).toMatch(/kb_ingest_documents_total\{[^}]*status="completed"[^}]*\} 1/);
    expect(text).toMatch(/kb_ingest_documents_total\{[^}]*status="failed"[^}]*\} 1/);
    expect(text).toMatch(/kb_rate_limited_total\{[^}]*scope="identity"[^}]*\} 1/);
  });

  it('exposes default process metrics and the content type', async () => {
    const metrics = new MetricsService('kb-test');

    const text = await metrics.render();
    expect(text).toContain('kb_process_resident_memory_bytes');
    expect(metrics.contentType).toContain('text/plain');
  });
});
