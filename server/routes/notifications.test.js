const express = require('express');
const jwt = require('jsonwebtoken');

// Keep real JWT verification while simulating an existing account without MongoDB.
jest.mock('../models/User', () => ({ exists: jest.fn().mockResolvedValue({ _id: 'user-from-jwt' }) }));

const { createRouter } = require('./notifications');
const requireAuth = require('../middleware/auth');
let server;
let base;
const service = {};
const token = () => jwt.sign({ id: 'user-from-jwt' }, process.env.JWT_SECRET);

beforeAll(async () => {
  process.env.JWT_SECRET = 'notifications-unit-test-only';
  const app = express();
  app.use(express.json());
  app.use('/api/notifications', createRouter(service, requireAuth));
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}/api/notifications`;
});
afterAll(async () => { await new Promise(resolve => server.close(resolve)); });
beforeEach(() => {
  for (const key of ['getPreferences', 'savePreferences', 'registerDevice', 'unregisterDevice', 'snooze']) {
    service[key] = jest.fn(async () => ({ ok: true }));
  }
});
const request = (path, method = 'GET', body, authorized = true) => fetch(`${base}${path}`, {
  method, headers: { 'Content-Type': 'application/json', ...(authorized ? { Authorization: `Bearer ${token()}` } : {}) },
  ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
});

test.each([['/prefs', 'GET'], ['/prefs', 'PATCH'], ['/migrate', 'POST'], ['/devices', 'POST'],
  ['/devices/i/s', 'DELETE'], ['/snooze', 'POST']])('auth is required for %s %s', async (path, method) => {
  expect((await request(path, method, {}, false)).status).toBe(401);
  Object.values(service).forEach(fn => expect(fn).not.toHaveBeenCalled());
});
test('request-supplied identity cannot override the authenticated owner', async () => {
  await request('/devices', 'POST', { userId: 'someone-else', token: 'fake' });
  expect(service.registerDevice).toHaveBeenCalledWith('user-from-jwt', expect.objectContaining({ userId: 'someone-else' }));
  // The service test separately proves only the first argument is saved as userId.
  await request('/devices/install/session', 'DELETE');
  expect(service.unregisterDevice).toHaveBeenCalledWith('user-from-jwt', 'install', 'session');
});
test('legacy migration only accepts the routine and uses conditional migration mode', async () => {
  await request('/migrate', 'POST', { routine: { amOn: true }, messages: false });
  expect(service.savePreferences).toHaveBeenCalledWith('user-from-jwt', { routine: { amOn: true } }, { migrate: true });
});
test.each([['invalid_preferences', 400], ['rate_limited', 429], ['user_not_found', 404], ['notifications_unavailable', 503]])(
  'error %s preserves HTTP semantics', async (error, status) => {
    service.savePreferences.mockResolvedValue({ error });
    const response = await request('/prefs', 'PATCH', {});
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ code: error });
  });
test('server exceptions never expose provider secrets or tokens', async () => {
  service.getPreferences.mockRejectedValue(new Error('PRIVATE_PROVIDER_TOKEN'));
  const response = await request('/prefs');
  expect(response.status).toBe(500);
  expect(await response.text()).not.toContain('PRIVATE');
});
