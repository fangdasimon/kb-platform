import { EventEmitter } from 'node:events';

import { describe, expect, it } from 'vitest';

import { createHttpMetricsMiddleware } from './http-metrics.middleware';
import { MetricsService } from './metrics.service';

interface FakeResponse extends EventEmitter {
  statusCode: number;
}

function createResponse(): FakeResponse {
  const response = new EventEmitter() as FakeResponse;
  response.statusCode = 200;
  return response;
}

describe('HTTP metrics middleware', () => {
  it('uses the route template, status class and duration', async () => {
    const metrics = new MetricsService('kb-test');
    const middleware = createHttpMetricsMiddleware({ metrics });
    const response = createResponse();
    const request = {
      method: 'POST',
      baseUrl: '',
      route: { path: '/qa/stream' },
      originalUrl: '/qa/stream?question=secret',
    };

    middleware(request, response, () => undefined);
    expect(await metrics.render()).toMatch(/kb_http_requests_in_flight\{[^}]*\} 1/);

    response.statusCode = 200;
    response.emit('finish');

    const text = await metrics.render();
    expect(text).toMatch(
      /kb_http_requests_total\{[^}]*method="POST"[^}]*route="\/qa\/stream"[^}]*status_class="2xx"[^}]*\} 1/,
    );
    expect(text).toMatch(/kb_http_requests_in_flight\{[^}]*\} 0/);
    expect(text).not.toContain('secret');
  });

  it('labels unmatched routes without high-cardinality paths', async () => {
    const metrics = new MetricsService('kb-test');
    const middleware = createHttpMetricsMiddleware({ metrics });
    const response = createResponse();
    const request = {
      method: 'GET',
      baseUrl: '',
      originalUrl: '/missing-route?unionId=someone',
    };

    middleware(request, response, () => undefined);
    response.statusCode = 404;
    response.emit('finish');

    const text = await metrics.render();
    expect(text).toMatch(/route="unmatched"/);
    expect(text).toContain('status_class="4xx"');
    expect(text).not.toContain('unionId');
    expect(text).not.toContain('someone');
  });

  it('counts a request once when close follows finish', async () => {
    const metrics = new MetricsService('kb-test');
    const middleware = createHttpMetricsMiddleware({ metrics });
    const response = createResponse();
    const request = { method: 'GET', baseUrl: '', route: { path: '/health' } };

    middleware(request, response, () => undefined);
    response.emit('finish');
    response.emit('close');

    const text = await metrics.render();
    expect(text).toMatch(/kb_http_requests_total\{[^}]*route="\/health"[^}]*\} 1/);
    expect(text).toMatch(/kb_http_requests_in_flight\{[^}]*\} 0/);
  });
});
