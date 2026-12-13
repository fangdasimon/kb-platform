import { expect, type Locator, type Page, test } from '@playwright/test';

import fixtures from '../fixtures/ui-e2e.json';

async function loginAt(page: Page, path: string, unionId: string, expected: RegExp): Promise<void> {
  await page.goto(path);
  await expect(page).toHaveURL(/\/ui\/login/);
  await page.getByLabel('本地开发 union id').fill(unionId);
  await page.getByRole('button', { name: '开发登录' }).click();
  await expect(page).toHaveURL(expected);
}

async function chooseSelect(
  page: Page,
  scope: Locator,
  label: string,
  option: string,
): Promise<void> {
  await scope.getByLabel(label, { exact: true }).click();
  await page.locator('.t-select-option', { hasText: option }).first().click();
}

function apiUrl(page: Page, path: string): string {
  return new URL(path, page.url()).toString();
}

const FOCUSABLE_SELECTOR =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

async function assertDialogFocusTrap(page: Page, dialog: Locator): Promise<void> {
  // Must run as soon as the dialog is visible: the handler is registered
  // synchronously on opening, not after TDesign's `opened` animation.
  await dialog.evaluate((element) => (element as HTMLElement).focus());
  await page.keyboard.press('Shift+Tab');
  expect(
    await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))),
  ).toBe(true);
  expect(await page.evaluate(() => document.activeElement?.getAttribute('role'))).not.toBe(
    'dialog',
  );

  // Wait for the initial focus fallback, then verify the Tab cycle.
  await expect
    .poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))))
    .toBe(true);
  const focusableCount = await dialog.locator(FOCUSABLE_SELECTOR).count();
  for (let index = 0; index <= focusableCount; index += 1) {
    await page.keyboard.press('Tab');
  }
  expect(
    await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))),
  ).toBe(true);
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
  await expect(page.getByRole('heading', { name: '登录后直接问制度' })).toBeVisible();

  await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toHaveText('跳到主内容');
  await page.keyboard.press('Enter');
  await expect(page.locator('#main-content')).toBeFocused();

  await page.getByLabel('本地开发 union id').fill(fixtures.unions.admin);
  await page.getByRole('button', { name: '开发登录' }).click();
  await expect(page).toHaveURL(/\/ui\/kbs$/);
  await expect(page.getByRole('heading', { name: '知识库' })).toBeVisible();
  await expect(page.getByText(fixtures.names.kbPrimary).first()).toBeVisible();
  await expect(page.getByText(fixtures.names.kbOther).first()).toBeVisible();
  await expect(page.getByRole('link', { name: '审计' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a KB row link opens documents with that KB selected', async ({ page }) => {
  await loginAt(page, '/ui/kbs', fixtures.unions.admin, /\/ui\/kbs$/);
  const response = page.waitForResponse(
    (candidate) =>
      new URL(candidate.url()).pathname === `/admin/kbs/${fixtures.kbs.primary}/documents`,
  );
  await page.getByRole('link', { name: `查看 ${fixtures.names.kbPrimary} 的文档` }).click();
  await expect(page).toHaveURL(new RegExp(`/ui/documents\\?kb=${fixtures.kbs.primary}`));
  expect((await response).status()).toBe(200);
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

test('knowledge admin can create a knowledge base in the managed department', async ({ page }) => {
  await loginAt(page, '/ui/kbs', fixtures.unions.kbAdmin, /\/ui\/kbs$/);
  const name = `UI E2E KBAdmin ${Date.now()}`;
  await page.getByRole('button', { name: '新建知识库' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('知识库名称').locator('input').fill(name);
  await chooseSelect(page, dialog, '所属部门', fixtures.names.departmentPrimary);
  const response = page.waitForResponse(
    (candidate) =>
      candidate.request().method() === 'POST' && new URL(candidate.url()).pathname === '/admin/kbs',
  );
  await dialog.getByRole('button', { name: '保存' }).click();
  expect((await response).status()).toBe(201);
  await expect(page.getByText(name).first()).toBeVisible();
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

  await expect(page.getByText('可访问', { exact: true })).toBeVisible();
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

test('browser main flow: create KB, upload, save ACL, preview, audit', async ({ page }) => {
  const errors = collectConsoleErrors(page);
  await loginAt(page, '/ui/kbs', fixtures.unions.admin, /\/ui\/kbs$/);

  const kbName = `UI E2E 新建库 ${Date.now()}`;
  await page.getByRole('button', { name: '新建知识库' }).click();
  const kbDialog = page.getByRole('dialog');
  await expect(kbDialog).toBeVisible();
  await kbDialog.getByLabel('知识库名称').locator('input').fill(kbName);
  await chooseSelect(page, kbDialog, '所属部门', fixtures.names.departmentPrimary);
  const createResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && new URL(response.url()).pathname === '/admin/kbs',
  );
  await kbDialog.getByRole('button', { name: '保存' }).click();
  expect((await createResponse).status()).toBe(201);
  await expect(page.getByText(kbName).first()).toBeVisible();

  const kbs = (await (
    await page.request.get(apiUrl(page, '/admin/kbs?scope=managed'))
  ).json()) as Array<{ id: string; name: string }>;
  const kb = kbs.find((item) => item.name === kbName);
  if (!kb) {
    throw new Error(`created knowledge base not found: ${kbName}`);
  }

  await page.goto('/ui/documents');
  await chooseSelect(page, page.locator('main'), '知识库', kbName);
  await expect(page.getByText('暂无文档')).toBeVisible();
  await page.getByRole('button', { name: '上传文档' }).click();
  const uploadDialog = page.getByRole('dialog', { name: '上传文档' });
  await expect(uploadDialog).toBeVisible();
  await assertDialogFocusTrap(page, uploadDialog);

  const dataTransfer = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['# UI E2E'], 'ui-e2e.md', { type: 'text/markdown' }));
    return transfer;
  });
  await uploadDialog.locator('.upload-drop').dispatchEvent('drop', { dataTransfer });
  await expect(uploadDialog.getByText('ui-e2e.md')).toBeVisible();
  const docTitle = `UI E2E 上传文档 ${Date.now()}`;
  await uploadDialog.getByLabel('文档标题').locator('input').fill(docTitle);
  const uploadResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && new URL(response.url()).pathname === '/documents',
  );
  await uploadDialog.getByRole('button', { name: '上传' }).click();
  expect((await uploadResponse).status()).toBe(201);
  await expect(page.getByText(docTitle).first()).toBeVisible();
  await expect(page.getByText('排队中').first()).toBeVisible();

  const documents = (await (
    await page.request.get(apiUrl(page, `/admin/kbs/${kb.id}/documents?limit=50`))
  ).json()) as { data: Array<{ id: string; title: string; status: string }> };
  const uploadedDocument = documents.data.find((item) => item.title === docTitle);
  if (!uploadedDocument) {
    throw new Error(`uploaded document not found: ${docTitle}`);
  }
  expect(uploadedDocument.status).toBe('pending');

  await page.getByRole('button', { name: `设置 ${docTitle} 的 ACL` }).click();
  const aclDialog = page.getByRole('dialog', { name: `文档 ACL · ${docTitle}` });
  await expect(aclDialog).toBeVisible();
  await assertDialogFocusTrap(page, aclDialog);
  await expect(aclDialog.getByText('当前文档 ACL：')).toBeVisible();

  const aclResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' &&
      new URL(response.url()).pathname === `/admin/documents/${uploadedDocument.id}/acl`,
  );
  await aclDialog.getByRole('button', { name: '保存' }).click();
  expect((await aclResponse).status()).toBe(200);
  await expect(aclDialog).toBeHidden();

  await page.goto('/ui/preview');
  await page.getByLabel('员工 union id').fill(fixtures.unions.employee);
  await page.getByLabel('文档 ID（UUID）').fill(uploadedDocument.id);
  await page.getByRole('button', { name: '查询' }).click();
  await expect(page.getByText('可访问', { exact: true })).toBeVisible();
  await expect(page.getByText(docTitle)).toBeVisible();

  await page.goto('/ui/audit');
  await page.getByLabel('动作', { exact: true }).fill('document.acl.update');
  await page.getByLabel('资源 ID（UUID）').fill(uploadedDocument.id);
  await page.getByRole('button', { name: '查询' }).click();
  await expect(page.getByText('document.acl.update').first()).toBeVisible();
  await expect(page.getByText(uploadedDocument.id).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('the create dialog traps focus and restores it on escape', async ({ page }) => {
  await loginAt(page, '/ui/kbs', fixtures.unions.admin, /\/ui\/kbs$/);
  const trigger = page.getByRole('button', { name: '新建知识库' });
  await trigger.click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await assertDialogFocusTrap(page, dialog);

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('an employee asks a question and sees the streamed answer with sources', async ({ page }) => {
  await loginAt(page, '/ui/chat', fixtures.unions.employee, /\/ui\/chat$/);
  await expect(page.getByRole('heading', { name: '问制度，直接得到带引用的答案' })).toBeVisible();
  await expect(page.getByRole('link', { name: '知识库' })).toHaveCount(0);

  await page.route('**/qa/stream', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body: [
        'event: answer\ndata: {"text":"年假有 10 天"}\n\n',
        'event: references\ndata: [{"chunkId":"chunk-1","documentId":"00000000-0000-4000-8000-0000000e1001","title":"UI 员工手册","similarity":0.92}]\n\n',
        'event: complete\ndata: {"messageId":"msg-1","answer":"年假有 10 天","references":[{"chunkId":"chunk-1","documentId":"00000000-0000-4000-8000-0000000e1001","title":"UI 员工手册","similarity":0.92}]}\n\n',
      ].join(''),
    }),
  );

  await page.getByLabel('输入问题').fill('年假有几天？');
  await page.getByRole('button', { name: '发送' }).click();
  await expect(page.getByText('年假有 10 天')).toBeVisible();
  await expect(page.getByText('UI 员工手册')).toBeVisible();
  await expect(page.getByText('参考来源')).toBeVisible();
});

test('an expired session redirects to login with a friendly message', async ({ page, context }) => {
  await loginAt(page, '/ui/kbs', fixtures.unions.admin, /\/ui\/kbs$/);
  await context.clearCookies();

  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '文档', exact: true })
    .click();
  await expect(page).toHaveURL(/\/ui\/login\?.*expired=1/);
  await expect(page.getByText('登录已过期，请重新登录后继续。')).toBeVisible();
  await expect(page.getByText('session cookie is required')).toHaveCount(0);
});

for (const viewport of [
  { width: 320, height: 800 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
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
    await expect(page).toHaveURL(/\/ui\/chat$/);

    for (const path of ['/ui/chat', '/ui/kbs', '/ui/documents', '/ui/preview', '/ui/audit']) {
      await page.goto(path);
      await expect(page.getByRole('heading').first()).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      ).toBeLessThanOrEqual(1);
    }
    expect(errors).toEqual([]);
  });
}
