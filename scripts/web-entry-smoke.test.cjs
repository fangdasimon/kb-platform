const assert = require('node:assert/strict');
const { test } = require('node:test');

const {
  checkOAuthLocation,
  checkSessionCookie,
  hasAttribute,
  parseSetCookies,
} = require('./web-entry-smoke.cjs');

test('parses one and several Set-Cookie headers', () => {
  const one = parseSetCookies({
    'set-cookie': 'kb_session=abc; Path=/; HttpOnly; SameSite=Lax; Secure',
  });
  assert.equal(one.length, 1);
  assert.equal(one[0].name, 'kb_session');
  assert.equal(one[0].value, 'abc');
  assert.equal(hasAttribute(one[0], 'secure'), true);

  const several = parseSetCookies({
    'set-cookie': ['kb_session=abc; Path=/; Secure', 'kb_oauth_state=xyz; Path=/auth/feishu'],
  });
  assert.deepEqual(
    several.map((cookie) => cookie.name),
    ['kb_session', 'kb_oauth_state'],
  );
});

test('requires HttpOnly, SameSite=Lax and Secure on the session cookie', () => {
  const [cookie] = parseSetCookies({
    'set-cookie': 'kb_session=abc; Path=/; HttpOnly; SameSite=Lax; Secure',
  });
  assert.doesNotThrow(() => checkSessionCookie(cookie));
  assert.throws(
    () =>
      checkSessionCookie(
        parseSetCookies({ 'set-cookie': 'kb_session=abc; Path=/; HttpOnly; SameSite=Lax' })[0],
      ),
    /secure/,
  );
});

test('validates the Feishu authorize redirect', () => {
  const location =
    'https://accounts.feishu.cn/open-apis/authen/v1/authorize?client_id=cli_test' +
    '&response_type=code&redirect_uri=https%3A%2F%2Fkb.test%2Fauth%2Ffeishu%2Fcallback&state=abc';
  assert.equal(
    checkOAuthLocation(location, 'https://kb.test/auth/feishu/callback').searchParams.get('state'),
    'abc',
  );
  assert.throws(
    () => checkOAuthLocation(location, 'https://other.test/auth/feishu/callback'),
    /redirect_uri/,
  );
  assert.throws(
    () => checkOAuthLocation('https://accounts.feishu.cn/other?client_id=x&state=y'),
    /unexpected Feishu authorize URL/,
  );
});
