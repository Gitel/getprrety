import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(new URL('../server/package.json', import.meta.url));
const express = require('express');
const cookieParser = require('cookie-parser');
const { createRouter } = require('./routes/adminNotifications');
const { signSession, COOKIE_NAME } = require('./services/adminAuth');
const { preferences } = require('./services/notifications/policy');
let server;
let base;
let config;
let audit;
let queued;
const userId = 'a'.repeat(24);
test.beforeAll(async () => {
  process.env.ADMIN_SESSION_SECRET = 'standalone-admin-notifications-test-only';
  process.env.ADMIN_ALLOWED_EMAILS = 'admin@example.test';
  const operations = {
    pageData: async query => ({ provider: { description: 'Push configured (mock)' }, config,
      filter: { userId: query.userId || null, type: query.type || '', status: query.status || '' },
      types: ['message_new', 'routine_am'], prefs: query.userId ? preferences() : null,
      devices: query.userId ? [{ platform: 'android', active: true, timeZone: 'Asia/Jerusalem', lastSeenAt: new Date(), token: 'PRIVATE_TOKEN_DO_NOT_RENDER' }] : [],
      rows: [{ userId, type: 'message_new', status: 'sent', reason: '<script>window.INJECTED=true</script>',
        attempts: 1, createdAt: new Date(), results: [{ ok: true, code: 'MOCK' }] }],
    }),
    saveConfig: async body => {
      config = { enabled: body.enabled === 'on', types: { message_new: body.type_message_new === 'on', routine_am: body.type_routine_am === 'on' } };
      return ['enabled', 'types.message_new', 'types.routine_am'];
    },
    queueTest: async id => { queued.push(id); return true; },
  };
  const app = express();
  app.use(cookieParser()); app.use(express.urlencoded({ extended: false }));
  app.set('view engine', 'ejs'); app.set('views', fileURLToPath(new URL('../server/views', import.meta.url)));
  app.use('/admin/notifications', createRouter({ operations, audit: async (_req, action) => audit.push(action) }));
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.afterAll(async () => { await new Promise(resolve => server.close(resolve)); });
test.beforeEach(async ({ context }) => {
  config = { enabled: false, types: { message_new: true, routine_am: true } }; audit = []; queued = [];
  await context.addCookies([{ name: COOKIE_NAME, value: signSession('admin@example.test'), url: base }]);
});
test('switches save, persist and audit; delivery text is escaped', async ({ page }) => {
  await page.goto(`${base}/admin/notifications`);
  await page.getByLabel('Enable phone notifications', { exact: true }).check();
  await page.getByLabel('routine_am', { exact: true }).uncheck();
  await page.getByRole('button', { name: 'Save notification settings' }).click();
  await expect(page.getByRole('status')).toHaveText('Notification settings saved.');
  await expect(page.getByLabel('Enable phone notifications', { exact: true })).toBeChecked();
  await expect(page.getByLabel('routine_am', { exact: true })).not.toBeChecked();
  expect(audit).toEqual(['notification_config_updated']);
  expect(await page.evaluate(() => window.INJECTED)).toBeUndefined();
  await page.screenshot({ path: '.e2e-build/admin-notifications.png', fullPage: true });
});
test('user view shows phone/preferences and queues an audited fixed-text test without exposing token', async ({ page }) => {
  await page.goto(`${base}/admin/notifications?userId=${userId}`);
  await expect(page.getByText(/android: active/)).toBeVisible();
  expect(await page.content()).not.toContain('PRIVATE_TOKEN_DO_NOT_RENDER');
  await page.getByRole('button', { name: 'Queue test notification' }).click();
  await expect(page.getByRole('status')).toContainText('Test queued');
  expect(queued).toEqual([userId]);
  expect(audit).toEqual(['notification_test_queued']);
});
test('a forged settings form is rejected before operations/audit run', async ({ page }) => {
  await page.goto(`${base}/admin/notifications`);
  const status = await page.evaluate(async () => (await fetch('/admin/notifications/settings', { method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'enabled=on&_csrf=forged' })).status);
  expect(status).toBe(403);
  expect(config.enabled).toBe(false);
  expect(audit).toEqual([]);
});
