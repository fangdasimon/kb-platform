#!/usr/bin/env node
// HTTPS entry smoke for the v1.1 admin console (T-058).
// Verifies TLS termination, SPA hosting, the Secure session cookie, CSRF,
// and the Feishu OAuth start/callback state binding without a real Feishu
// login. Run against the local smoke override; see docs/RUNBOOK.md §2.11.
//
// Usage:
//   node scripts/web-entry-smoke.cjs --ca /tmp/caddy-root.crt
//   SMOKE_BASE_URL=https://kb.internal.example \
//     node scripts/web-entry-smoke.cjs --ca /etc/ssl/company-ca.pem \
//     --redirect-uri https://kb.internal.example/auth/feishu/callback
require('dotenv').config({ quiet: true });

const { readFileSync } = require('node:fs');
const https = require('node:https');
const { parseArgs } = require('node:util');

const DEFAULT_BASE_URL = 'https://localhost:8443';
const DEFAULT_UNION_ID = 'demo-union-001';

function parseSetCookies(headers) {
  const raw = headers['set-cookie'];
  const values = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return values.map((value) => {
    const [pair, ...attributes] = value.split(';').map((part) => part.trim());
    const separator = pair.indexOf('=');
    return {
      name: pair.slice(0, separator),
      value: pair.slice(separator + 1),
      attributes: attributes.map((attribute) => attribute.toLowerCase()),
      raw: value,
    };
  });
}

function hasAttribute(cookie, name) {
  const prefix = `${name.toLowerCase()}=`;
  return cookie.attributes.some(
    (attribute) => attribute === name.toLowerCase() || attribute.startsWith(prefix),
  );
}

function checkSessionCookie(cookie) {
  if (!cookie) {
    throw new Error('login response did not set a session cookie');
  }
  for (const attribute of ['httponly', 'samesite=lax', 'secure']) {
    if (!hasAttribute(cookie, attribute)) {
      throw new Error(`session cookie is missing ${attribute}`);
    }
  }
}

function checkOAuthLocation(location, expectedRedirectUri) {
  const url = new URL(location);
  if (url.hostname !== 'accounts.feishu.cn' || url.pathname !== '/open-apis/authen/v1/authorize') {
    throw new Error(`unexpected Feishu authorize URL: ${url.origin}${url.pathname}`);
  }
  for (const key of ['client_id', 'state']) {
    if (!url.searchParams.get(key)) {
      throw new Error(`Feishu authorize URL is missing ${key}`);
    }
  }
  if (url.searchParams.get('response_type') !== 'code') {
    throw new Error('Feishu authorize URL is missing response_type=code');
  }
  const redirectUri = url.searchParams.get('redirect_uri');
  if (!redirectUri || !redirectUri.startsWith('https://')) {
    throw new Error('Feishu authorize URL has a non-HTTPS redirect_uri');
  }
  if (expectedRedirectUri && redirectUri !== expectedRedirectUri) {
    throw new Error('redirect_uri does not match the registered value');
  }
  return url;
}

function request(baseUrl, path, options = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, baseUrl);
    const requestOptions = {
      method: options.method ?? 'GET',
      headers: options.headers,
      timeout: options.timeoutMs ?? 10_000,
    };
    if (url.protocol !== 'https:') {
      return reject(new Error(`smoke requires https, got ${url.protocol}`));
    }
    if (options.ca) {
      requestOptions.ca = options.ca;
    }
    if (options.insecure) {
      requestOptions.rejectUnauthorized = false;
    }
    const clientRequest = https.request(url, requestOptions, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    clientRequest.on('timeout', () => clientRequest.destroy(new Error('request timed out')));
    clientRequest.on('error', reject);
    if (options.body !== undefined) {
      clientRequest.write(options.body);
    }
    clientRequest.end();
  });
}

function jsonBody(response) {
  try {
    return JSON.parse(response.body);
  } catch {
    throw new Error(`expected JSON, got: ${response.body.slice(0, 120)}`);
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      'base-url': { type: 'string' },
      ca: { type: 'string' },
      insecure: { type: 'boolean', default: false },
      'union-id': { type: 'string' },
      'redirect-uri': { type: 'string' },
      json: { type: 'boolean', default: false },
    },
  });
  const baseUrl = values['base-url'] ?? process.env.SMOKE_BASE_URL ?? DEFAULT_BASE_URL;
  const caPath = values.ca ?? process.env.SMOKE_CA_FILE;
  const unionId =
    values['union-id'] ??
    process.env.SMOKE_UNION_ID ??
    process.env.DEMO_UNION_ID ??
    DEFAULT_UNION_ID;
  const expectedRedirectUri =
    values['redirect-uri'] ?? process.env.FEISHU_OAUTH_REDIRECT_URI ?? undefined;
  const transport = {
    ca: caPath ? readFileSync(caPath) : undefined,
    insecure: values.insecure,
  };
  const checks = [];

  const record = (name) => {
    checks.push(name);
    if (!values.json) {
      console.log(`ok - ${name}`);
    }
  };

  const health = await request(baseUrl, '/health', transport);
  if (health.status !== 200) {
    throw new Error(`/health returned ${health.status}`);
  }
  record('HTTPS health endpoint');

  const csp = String(health.headers['content-security-policy'] ?? '');
  if (
    !csp.includes("default-src 'self'") ||
    !csp.includes("frame-ancestors 'none'") ||
    health.headers['x-frame-options'] !== 'DENY' ||
    health.headers['x-content-type-options'] !== 'nosniff' ||
    health.headers['referrer-policy'] !== 'no-referrer' ||
    !String(health.headers['permissions-policy'] ?? '').includes('camera=()')
  ) {
    throw new Error('security headers are missing or incomplete');
  }
  record('security headers');

  const ui = await request(baseUrl, '/ui/', transport);
  if (ui.status !== 200 || !String(ui.headers['content-type']).includes('text/html')) {
    throw new Error(`/ui/ returned ${ui.status} (is web/dist built into the image?)`);
  }
  record('SPA served over HTTPS');

  const root = await request(baseUrl, '/', transport);
  const rootLocation = new URL(String(root.headers.location ?? ''), baseUrl);
  if (root.status !== 302 || rootLocation.pathname !== '/ui/') {
    throw new Error(`/ returned ${root.status} ${root.headers.location ?? '(no location)'}`);
  }
  record('root redirects to /ui/');

  const login = await request(baseUrl, '/auth/dev-login', {
    ...transport,
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ unionId }),
  });
  if (login.status !== 200) {
    throw new Error(`dev login returned ${login.status}: ${login.body.slice(0, 120)}`);
  }
  const loginBody = jsonBody(login);
  const cookies = parseSetCookies(login.headers);
  const sessionCookie = cookies.find((cookie) => /^kb_session/.test(cookie.name));
  checkSessionCookie(sessionCookie);
  if (!loginBody.csrfToken) {
    throw new Error('dev login did not return a CSRF token');
  }
  record('Secure HttpOnly session cookie over HTTPS');

  const cookieHeader = `${sessionCookie.name}=${sessionCookie.value}`;
  const me = await request(baseUrl, '/auth/me', {
    ...transport,
    headers: { cookie: cookieHeader },
  });
  const meBody = jsonBody(me);
  if (me.status !== 200 || meBody.employeeId !== loginBody.employeeId) {
    throw new Error(`/auth/me returned ${me.status}`);
  }
  record('session cookie authenticates /auth/me');

  const missingCsrf = await request(baseUrl, '/auth/logout', {
    ...transport,
    method: 'POST',
    headers: { cookie: cookieHeader },
  });
  if (missingCsrf.status !== 403 || jsonBody(missingCsrf).error?.code !== 'CSRF_INVALID') {
    throw new Error(`logout without CSRF returned ${missingCsrf.status}`);
  }
  record('write without CSRF is rejected');

  const logout = await request(baseUrl, '/auth/logout', {
    ...transport,
    method: 'POST',
    headers: { cookie: cookieHeader, 'x-csrf-token': loginBody.csrfToken },
  });
  if (logout.status !== 204) {
    throw new Error(`logout returned ${logout.status}`);
  }
  const afterLogout = await request(baseUrl, '/auth/me', {
    ...transport,
    headers: { cookie: cookieHeader },
  });
  if (afterLogout.status !== 401) {
    throw new Error(`session still valid after logout (${afterLogout.status})`);
  }
  record('logout revokes the server-side session');

  const start = await request(baseUrl, '/auth/feishu/start', transport);
  if (start.status !== 302) {
    throw new Error(`OAuth start returned ${start.status} (is FEISHU_OAUTH_REDIRECT_URI set?)`);
  }
  const authorizeUrl = checkOAuthLocation(
    String(start.headers.location ?? ''),
    expectedRedirectUri,
  );
  const stateCookie = parseSetCookies(start.headers).find(
    (cookie) => cookie.name === 'kb_oauth_state',
  );
  if (!stateCookie) {
    throw new Error('OAuth start did not set the state cookie');
  }
  for (const attribute of ['httponly', 'secure', 'samesite=lax']) {
    if (!hasAttribute(stateCookie, attribute)) {
      throw new Error(`OAuth state cookie is missing ${attribute}`);
    }
  }
  if (stateCookie.value !== authorizeUrl.searchParams.get('state')) {
    throw new Error('OAuth state cookie does not match the authorize state');
  }
  record('OAuth start redirects with a one-time state cookie');

  const callback = await request(baseUrl, '/auth/feishu/callback?code=smoke&state=forged', {
    ...transport,
    headers: { cookie: `kb_oauth_state=${stateCookie.value}` },
  });
  const callbackLocation = new URL(String(callback.headers.location ?? ''), baseUrl);
  const sessionSet = parseSetCookies(callback.headers).some((cookie) =>
    /^kb_session/.test(cookie.name),
  );
  if (callbackLocation.pathname !== '/ui/login' || sessionSet) {
    throw new Error('mismatched OAuth state was not rejected');
  }
  record('OAuth callback rejects a mismatched state');

  if (values.json) {
    console.log(JSON.stringify({ ok: true, baseUrl, checks }, null, 2));
  } else {
    console.log(`\nweb-entry smoke passed (${checks.length} checks) against ${baseUrl}`);
  }
}

module.exports = { checkOAuthLocation, checkSessionCookie, hasAttribute, parseSetCookies };

if (require.main === module) {
  main().catch((error) => {
    console.error(`web-entry smoke failed: ${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  });
}
