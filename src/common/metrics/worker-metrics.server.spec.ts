import { describe, expect, it } from 'vitest';

import { MetricsService } from './metrics.service';
import { WorkerMetricsServer } from './worker-metrics.server';

describe('WorkerMetricsServer', () => {
  it('serves the worker registry on /metrics and rejects other paths', async () => {
    const metrics = new MetricsService('kb-worker');
    metrics.recordIngest('completed');
    const server = new WorkerMetricsServer(metrics);

    try {
      const port = await server.start(0);

      const response = await fetch(`http://127.0.0.1:${port}/metrics`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/plain');
      const text = await response.text();
      expect(text).toContain('kb_ingest_documents_total');
      expect(text).toContain('kb_process_resident_memory_bytes');

      const missing = await fetch(`http://127.0.0.1:${port}/health`);
      expect(missing.status).toBe(404);
    } finally {
      await server.stop();
    }
  });
});
