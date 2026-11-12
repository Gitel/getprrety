// Real HTTP + JWT middleware; persistence and deletion are fakes. No DB is connected.
const express = require('express');
const jwt = require('jsonwebtoken');
jest.mock('../models/User', () => ({ exists: jest.fn() }));
jest.mock('../services/deleteUser', () => ({ deleteUserAndData: jest.fn() }));
const User = require('../models/User');
const { deleteUserAndData } = require('../services/deleteUser');
const router = require('./auth');
const ID = '64b000000000000000000001';
const EMAIL = 'ada@example.test';
let server, base, token;
const previousSecret = process.env.JWT_SECRET;

beforeAll(async () => {
  process.env.JWT_SECRET = 'synthetic-account-deletion-test-secret';
  token = jwt.sign({ id: ID, email: EMAIL }, process.env.JWT_SECRET);
  const app = express();
  app.use(express.json());
  app.use('/api/auth', router);
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => {
  await new Promise(resolve => server.close(resolve));
  if (previousSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = previousSecret;
});
beforeEach(() => {
  jest.clearAllMocks();
  User.exists.mockResolvedValue({ _id: ID });
  deleteUserAndData.mockResolvedValue({ ok: true, counts: { Upload: 2 } });
});
async function post(body = { confirmEmail: EMAIL, acknowledged: true }, authorization = `Bearer ${token}`) {
  const res = await fetch(`${base}/api/auth/delete-account`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', authorization }, body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json(), cache: res.headers.get('cache-control') };
}

test.each(['', 'Bearer invalid'])('rejects unauthenticated deletion (%s)', async header => {
  expect((await post(undefined, header)).status).toBe(401);
  expect(deleteUserAndData).not.toHaveBeenCalled();
});
test('old JWTs for a deleted account cannot delete or access protected routes', async () => {
  User.exists.mockResolvedValue(null);
  expect((await post()).status).toBe(401);
  expect(deleteUserAndData).not.toHaveBeenCalled();
  expect((await fetch(`${base}/api/auth/me`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(401);
});
test('signed tokens without a user id are rejected', async () => {
  expect((await post(undefined, `Bearer ${jwt.sign({ email: EMAIL }, process.env.JWT_SECRET)}`)).status).toBe(401);
  expect(User.exists).not.toHaveBeenCalled();
});
test('account lookup failure fails closed without deleting', async () => {
  User.exists.mockRejectedValueOnce(new Error('private database details'));
  const result = await post();
  expect(result.status).toBe(503);
  expect(JSON.stringify(result.body)).not.toContain('private');
  expect(deleteUserAndData).not.toHaveBeenCalled();
});
test.each([
  {}, { confirmEmail: EMAIL }, { confirmEmail: EMAIL, acknowledged: false },
  { confirmEmail: EMAIL, acknowledged: 'true' }, { confirmEmail: {}, acknowledged: true },
  { confirmEmail: '', acknowledged: true },
])('requires typed email and explicit boolean acknowledgment: %j', async body => {
  expect((await post(body)).status).toBe(400);
  expect(deleteUserAndData).not.toHaveBeenCalled();
});
test('matching confirmation deletes only the authenticated id, ignoring a supplied target id', async () => {
  const result = await post({ confirmEmail: ` ${EMAIL.toUpperCase()} `, acknowledged: true, userId: 'another-user' });
  expect(result).toEqual({ status: 200, body: { deleted: true }, cache: 'no-store' });
  expect(deleteUserAndData).toHaveBeenCalledWith(ID, ` ${EMAIL.toUpperCase()} `);
});
test('service email mismatch returns a validation error', async () => {
  deleteUserAndData.mockResolvedValue({ ok: false, code: 'delete_confirm_mismatch' });
  const result = await post({ confirmEmail: 'other@example.test', acknowledged: true });
  expect(result.status).toBe(400);
  expect(result.body.code).toBe('delete_confirm_mismatch');
});
test('account removed between authentication and deletion returns not found', async () => {
  deleteUserAndData.mockResolvedValue({ ok: false, code: 'user_notfound' });
  expect((await post()).status).toBe(404);
});
test('partial service failure permits retry without exposing private details', async () => {
  const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    deleteUserAndData.mockRejectedValueOnce(new Error(`secret ${EMAIL}`));
    const result = await post();
    expect(result.status).toBe(500);
    expect(result.body.code).toBe('account_delete_failed');
    expect(JSON.stringify([result.body, spy.mock.calls])).not.toContain(EMAIL);
  } finally { spy.mockRestore(); }
});
