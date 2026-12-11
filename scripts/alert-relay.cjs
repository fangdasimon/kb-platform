#!/usr/bin/env node
// Alertmanager -> Feishu custom bot relay.
// Alertmanager posts generic JSON; Feishu expects {msg_type, content:{text}}.
// Env:
//   FEISHU_ALERT_WEBHOOK   Feishu custom-bot webhook URL (empty = log only)
//   FEISHU_ALERT_SIGN_SECRET  optional signing secret (签名校验)
//   FEISHU_ALERT_KEYWORD   optional keyword prepended to every message
//   RELAY_PORT             default 9099
const http = require('node:http');
const { createHmac } = require('node:crypto');

const MAX_BODY_BYTES = 1024 * 1024;

function buildFeishuText(payload) {
  const alerts = Array.isArray(payload.alerts) ? payload.alerts : [];
  const firing = alerts.filter((alert) => alert.status === 'firing').length;
  const resolved = alerts.filter((alert) => alert.status === 'resolved').length;
  const status = typeof payload.status === 'string' ? payload.status : 'firing';
  const keyword = process.env.FEISHU_ALERT_KEYWORD || 'KB告警';
  const lines = [`${keyword} [${status.toUpperCase()}] ${firing} firing / ${resolved} resolved`];

  for (const alert of alerts.slice(0, 10)) {
    const labels = alert.labels || {};
    const annotations = alert.annotations || {};
    const name = labels.alertname || 'alert';
    const severity = labels.severity ? ` (${labels.severity})` : '';
    const summary = annotations.summary || annotations.description || '';
    lines.push(`- ${name}${severity}: ${summary}`);
    if (annotations.runbook) {
      lines.push(`  runbook: ${annotations.runbook}`);
    }
  }
  if (alerts.length > 10) {
    lines.push(`... +${alerts.length - 10} more alerts`);
  }
  if (payload.externalURL) {
    lines.push(`alertmanager: ${payload.externalURL}`);
  }
  return lines.join('\n');
}

function signFeishu(timestamp, secret) {
  const stringToSign = `${timestamp}\n${secret}`;
  return createHmac('sha256', stringToSign).update('').digest('base64');
}

async function sendToFeishu(text) {
  const webhook = process.env.FEISHU_ALERT_WEBHOOK;
  if (!webhook) {
    console.error('feishu webhook is not configured; alert dropped');
    return { skipped: true };
  }

  const body = { msg_type: 'text', content: { text } };
  const secret = process.env.FEISHU_ALERT_SIGN_SECRET;
  if (secret) {
    const timestamp = String(Math.floor(Date.now() / 1_000));
    body.timestamp = timestamp;
    body.sign = signFeishu(timestamp, secret);
  }

  const response = await fetch(webhook, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5_000),
  });
  const responseText = await response.text();
  if (!response.ok) {
    throw new Error(`feishu webhook ${response.status}: ${responseText.slice(0, 200)}`);
  }
  try {
    const parsed = JSON.parse(responseText);
    if (typeof parsed.code === 'number' && parsed.code !== 0) {
      throw new Error(`feishu error ${parsed.code}: ${parsed.msg ?? ''}`);
    }
  } catch (error) {
    if (error instanceof SyntaxError) {
      return { skipped: false };
    }
    throw error;
  }
  console.log('feishu alert delivered');
  return { skipped: false };
}

function createRelayServer() {
  return http.createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/health') {
      response.statusCode = 200;
      response.end('ok');
      return;
    }
    if (request.method !== 'POST' || request.url !== '/alert') {
      response.statusCode = 404;
      response.end('not found');
      return;
    }

    let body = '';
    request.on('data', (chunk) => {
      body += chunk.toString();
      if (body.length > MAX_BODY_BYTES) {
        request.destroy();
      }
    });
    request.on('end', () => {
      void (async () => {
        try {
          const payload = JSON.parse(body);
          const text = buildFeishuText(payload);
          await sendToFeishu(text);
          response.statusCode = 202;
          response.end('accepted');
        } catch (error) {
          console.error(
            `alert relay failed: ${error instanceof Error ? error.message : String(error)}`,
          );
          response.statusCode = 502;
          response.end('relay error');
        }
      })();
    });
  });
}

if (require.main === module) {
  const port = Number(process.env.RELAY_PORT || 9099);
  createRelayServer().listen(port, '0.0.0.0', () => {
    console.log(`alert relay listening on :${port}`);
  });
}

module.exports = { buildFeishuText, createRelayServer, signFeishu };
