const assert = require('node:assert/strict');
const test = require('node:test');

const { buildFeishuText, signFeishu } = require('./alert-relay.cjs');

test('builds a Feishu text with firing/resolved counts and annotations', () => {
  const text = buildFeishuText({
    status: 'firing',
    alerts: [
      {
        status: 'firing',
        labels: { alertname: 'KbInstanceDown', severity: 'page' },
        annotations: { summary: 'kb-api is down', runbook: 'docs/RUNBOOK.md' },
      },
      {
        status: 'resolved',
        labels: { alertname: 'KbHigh5xxRate' },
        annotations: { summary: '5xx recovered' },
      },
    ],
    externalURL: 'http://alertmanager:9093',
  });

  assert.match(text, /KB告警 \[FIRING\] 1 firing \/ 1 resolved/);
  assert.match(text, /KbInstanceDown \(page\): kb-api is down/);
  assert.match(text, /runbook: docs\/RUNBOOK\.md/);
  assert.match(text, /KbHigh5xxRate: 5xx recovered/);
  assert.match(text, /alertmanager: http:\/\/alertmanager:9093/);
});

test('signs the Feishu timestamp with the documented HMAC scheme', () => {
  const signature = signFeishu('1700000000', 'secret');
  assert.match(signature, /^[A-Za-z0-9+/]+=*$/);
  assert.equal(signature, signFeishu('1700000000', 'secret'));
  assert.notEqual(signature, signFeishu('1700000001', 'secret'));
});
