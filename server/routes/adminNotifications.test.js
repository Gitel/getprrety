const express = require('express');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const path = require('path');
const { createRouter } = require('./adminNotifications');
const { signSession, COOKIE_NAME } = require('../services/adminAuth');
let server;
let base;
let cookie;
let csrf;
const operations = {};
const audit = jest.fn(async () => {});

beforeAll(async () => {
  process.env.ADMIN_ALLOWED_EMAILS = 'admin@example.test';
  process.env.ADMIN_SESSION_SECRET = 'admin-notifications-test-only';
  const session = signSession('admin@example.test');
  csrf = jwt.decode(session).csrf;
  cookie = `${COOKIE_NAME}=${session}`;
  const app = express();
  app.use(cookieParser()); app.use(express.urlencoded({ extended: false }));
  app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '../views'));
  app.use('/admin/notifications', createRouter({ operations, audit }));
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}/admin/notifications`;
});
afterAll(async () => { await new Promise(resolve => server.close(resolve)); });
beforeEach(() => {
  audit.mockClear();
  operations.pageData = jest.fn(async () => ({ provider: { description: 'Push disabled' }, config: { enabled: false, types: {} },
    rows: [], devices: [], prefs: null, filter: {}, types: ['message_new'] }));
  operations.saveConfig = jest.fn(async () => ['enabled']);
  operations.queueTest = jest.fn(async () => true);
});
function post(endpoint, body = {}) {
  return fetch(`${base}${endpoint}`, { method: 'POST', redirect: 'manual',
    headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
}
test('unauthenticated admin cannot read delivery history', async () => {
  const response = await fetch(base, { redirect: 'manual' });
  expect(response.status).toBe(302);
  expect(response.headers.get('location')).toBe('/admin/login');
  expect(operations.pageData).not.toHaveBeenCalled();
});
test('page renders status/switches and escapes diagnostic text', async () => {
  const data = await operations.pageData();
  data.provider.description = '<script>alert(1)</script>';
  operations.pageData.mockResolvedValue(data);
  const response = await fetch(base, { headers: { Cookie: cookie } });
  const html = await response.text();
  expect(response.status).toBe(200);
  expect(html).toContain('Enable phone notifications');
  expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  expect(html).not.toContain('<script>alert(1)</script>');
  expect(response.headers.get('cache-control')).toBe('no-store');
});
test.each(['/settings', `/test/${'a'.repeat(24)}`])('CSRF prevents a forged POST to %s', async endpoint => {
  expect((await post(endpoint)).status).toBe(403);
  expect(operations.saveConfig).not.toHaveBeenCalled();
  expect(operations.queueTest).not.toHaveBeenCalled();
  expect(audit).not.toHaveBeenCalled();
});
test('switch changes and fixed-text test queue are audited only after success', async () => {
  expect((await post('/settings', { _csrf: csrf, enabled: 'on' })).status).toBe(302);
  expect(audit).toHaveBeenCalledWith(expect.anything(), 'notification_config_updated', { fields: ['enabled'] });
  audit.mockClear();
  const userId = 'a'.repeat(24);
  expect((await post(`/test/${userId}`, { _csrf: csrf, body: 'must be ignored' })).status).toBe(302);
  expect(operations.queueTest).toHaveBeenCalledWith(userId, 'admin@example.test');
  expect(audit).toHaveBeenCalledWith(expect.anything(), 'notification_test_queued', { userId });
  audit.mockClear(); operations.queueTest.mockResolvedValue(false);
  expect((await post(`/test/${userId}`, { _csrf: csrf })).status).toBe(400);
  expect(audit).not.toHaveBeenCalled();
});
