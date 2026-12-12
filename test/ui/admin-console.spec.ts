import { expect, type Page, test } from '@playwright/test';

import fixtures from '../fixtures/ui-e2e.json';

async function loginAt(page: Page, path: string, unionId: string, expected: RegExp): Promise<void> {
  await page.goto(path);
  await expect(page).toHaveURL(/\/ui\/login/);
  await page.getByLabel('本地开发 union id').fill(unionId);
  await page.getByRole('button', { name: '开发登录' }).click();
  await expect(page).toHaveURL(expected);
}

function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() !== 'error') {
      return;
    }
    // The unauthenticated route guard probes /auth/me; its 401 is expected.
    if (message.location().url.endsWith('/auth/me')) {
      return;
    }
    errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

test('unauthenticated routes redirect, keyboard works, and admin sees the console', async ({
  page,
}) => {
  const errors = collectConsoleErrors(page);
  await page.goto('/ui/kbs');
  await expect(page).toHaveURL(/\/ui\/login\?redirect=/);
  await expect(page.getByRole('heading', { name: '企业知识助手 · 管理端' })).toBeVisible();

  await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toHaveText('跳到主内容');
  await page.keyboard.press('Enter');
  await expect(page.locator('#main-content')).toBeFocused();

  await page.getByLabel('本地开发 union id').fill(fixtures.unions.admin);
  await page.getByRole('button', { name: '开发登录' }).click();
  await expect(page).toHaveURL(/\/ui\/kbs$/);
  await expect(page.getByRole('heading', { name: '知识库' })).toBeVisible();
  await expect(page.getByText(fixtures.names.kbPrimary).first()).toBeVisible();
  await expect(page.getByRole('link', { name: '审计' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('knowledge admin only sees managed knowledge bases and cannot open audit', async ({
  page,
}) => {
  await loginAt(page, '/ui/kbs', fixtures.unions.kbAdmin, /\/ui\/kbs$/);
  await expect(page.getByText(fixtures.names.kbPrimary).first()).toBeVisible();
  await expect(page.getByText(fixtures.names.kbOther)).toHaveCount(0);
  await expect(page.getByRole('link', { name: '审计' })).toHaveCount(0);

  await page.goto('/ui/audit');
  await expect(page).toHaveURL(/\/ui\/forbidden$/);
});

test('an employee without an admin role lands on the forbidden page', async ({ page }) => {
  await loginAt(page, '/ui/kbs', fixtures.unions.employee, /\/ui\/forbidden$/);
  await expect(page.getByRole('heading', { name: '无管理权限' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(0);
});

test('permission preview explains allow and deny decisions', async ({ page }) => {
  await loginAt(page, '/ui/preview', fixtures.unions.admin, /\/ui\/preview$/);
  await page.getByLabel('员工 union id').fill(fixtures.unions.employee);
  await page.getByLabel('文档 ID（UUID）').fill(fixtures.documents.readable);
  await page.getByRole('button', { name: '查询' }).click();

  await expect(page.getByText('可访问')).toBeVisible();
  await expect(page.getByText(fixtures.names.docReadable)).toBeVisible();
  await expect(page.getByText('满足组与密级条件')).toBeVisible();

  await page.getByLabel('文档 ID（UUID）').fill(fixtures.documents.restricted);
  await page.getByRole('button', { name: '查询' }).click();
  await expect(page.getByText('不可访问')).toBeVisible();
  await expect(page.getByText(/CLASSIFICATION_TOO_LOW/)).toBeVisible();
});

test('audit filters return the seeded ACL change rows', async ({ page }) => {
  await loginAt(page, '/ui/audit', fixtures.unions.admin, /\/ui\/audit$/);
  await expect(page.getByRole('heading', { name: '审计日志' })).toBeVisible();
  await page.getByLabel('动作', { exact: true }).fill(fixtures.auditAction);
  await page.getByRole('button', { name: '查询' }).click();

  await expect(page.getByText(fixtures.auditAction).first()).toBeVisible();
  await expect(page.getByText('CLASSIFICATION_TOO_LOW').first()).toBeVisible();
});

test('session cookies are hardened and writes require the CSRF token', async ({ page }) => {
  const response = await page.goto('/ui/login');
  const headers = response?.headers() ?? {};
  expect(headers['content-security-policy']).toContain("default-src 'self'");
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['x-content-type-options']).toBe('nosniff');

  await loginAt(page, '/ui/kbs', fixtures.unions.admin, /\/ui\/kbs$/);
  const session = (await page.context().cookies()).find((cookie) => cookie.name === 'kb_session');
  expect(session?.httpOnly).toBe(true);
  expect(session?.sameSite).toBe('Lax');
  // The E2E API runs over HTTP in test mode; HTTPS sets Secure (T-058 smoke).
  expect(session?.secure).toBe(false);

  const me = await page.request.get('/auth/me');
  const { csrfToken } = (await me.json()) as { csrfToken: string };
  const body = { aclGroupIds: [fixtures.subtreeGroups.primary] };

  const rejected = await page.request.patch(`/admin/documents/${fixtures.documents.readable}/acl`, {
    data: body,
  });
  expect(rejected.status()).toBe(403);
  expect((await rejected.json()) as unknown).toMatchObject({
    error: { code: 'CSRF_INVALID' },
  });

  const accepted = await page.request.patch(`/admin/documents/${fixtures.documents.readable}/acl`, {
    data: body,
    headers: { 'x-csrf-token': csrfToken },
  });
  expect(accepted.status()).toBe(200);
});

test('the create dialog traps focus and restores it on escape', async ({ page }) => {
  await loginAt(page, '/ui/kbs', fixtures.unions.admin, /\/ui\/kbs$/);
  const trigger = page.getByRole('button', { name: '新建知识库' });
  await trigger.click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))))
    .toBe(true);

  for (let index = 0; index < 8; index += 1) {
    await page.keyboard.press('Tab');
  }
  await expect
    .poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))))
    .toBe(true);

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

for (const viewport of [
  { width: 320, height: 800 },
  { width: 768, height: 1024 },
]) {
  test(`no horizontal overflow at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const errors = collectConsoleErrors(page);
    await page.goto('/ui/login');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(1);

    await page.getByLabel('本地开发 union id').fill(fixtures.unions.admin);
    await page.getByRole('button', { name: '开发登录' }).click();
    await expect(page).toHaveURL(/\/ui\/$/);
    await page.goto('/ui/kbs');
    await expect(page.getByRole('heading', { name: '知识库' })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });
}
