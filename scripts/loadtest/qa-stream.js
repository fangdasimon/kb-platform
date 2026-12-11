import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://api:3000';
const UNION_ID = __ENV.UNION_ID;
const QUESTION = __ENV.QUESTION || '年假有几天？';
const VUS = Number(__ENV.VUS || 50);
const DURATION = __ENV.DURATION || '60s';
const ID_PREFIX = __ENV.ID_PREFIX || 'k6';

const complete = new Trend('qa_complete_ms', true);
const qaErrors = new Rate('qa_errors');
const qaRequests = new Counter('qa_requests');

if (!UNION_ID) {
  throw new Error('UNION_ID is required');
}

export const options = {
  scenarios: {
    qa_stream: {
      executor: 'constant-vus',
      vus: VUS,
      duration: DURATION,
    },
  },
  thresholds: {
    qa_errors: ['rate<0.01'],
    qa_complete_ms: ['p(95)<20000'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(50)', 'p(95)', 'p(99)', 'max'],
};

export default function () {
  const requestId = `${ID_PREFIX}-${__VU}-${__ITER}-${Date.now()}`;
  const payload = JSON.stringify({
    question: QUESTION,
    sessionId: `k6-session-${__VU}`,
  });
  const response = http.post(`${BASE_URL}/qa/stream`, payload, {
    headers: {
      'content-type': 'application/json',
      'x-union-id': UNION_ID,
      'x-request-id': requestId,
    },
    timeout: __ENV.TIMEOUT || '90s',
    tags: { endpoint: 'qa_stream' },
  });

  qaRequests.add(1);
  complete.add(response.timings.duration);
  const ok = check(response, {
    'status 200': (res) => res.status === 200,
    'complete event': (res) => typeof res.body === 'string' && res.body.includes('event: complete'),
    'no error event': (res) => typeof res.body !== 'string' || !res.body.includes('event: error'),
  });
  qaErrors.add(!ok);
  // Model one user asking one question at a time, not an error-retry storm.
  sleep(Number(__ENV.SLEEP || 1));
}
