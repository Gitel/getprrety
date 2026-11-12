const settings = require('./settings');

const userId = 'a'.repeat(24);
const device = { installationId: '00000000-0000-4000-8000-000000000001',
  sessionId: '00000000-0000-4000-8000-000000000002', token: 't'.repeat(100), platform: 'ios',
  timeZone: 'Asia/Jerusalem', language: 'he' };

test.each([{ ...device, token: 'x' }, { ...device, token: 'bad token with spaces' },
  { ...device, platform: 'web' }, { ...device, timeZone: 'invalid' }, { ...device, sessionId: 'invalid' }])(
  'reject malformed device registration %#', body => expect(settings.cleanDevice(body)).toBeNull());

test('registration binds the token to the authenticated user and retires previous sessions', async () => {
  const model = { updateMany: jest.fn(), findOneAndUpdate: jest.fn() };
  const deps = { model, userModel: { exists: async () => true }, rateLimit: async () => true };
  expect(await settings.registerDevice(userId, device, deps)).toEqual({ ok: true });
  expect(model.findOneAndUpdate).toHaveBeenCalledWith({ token: device.token },
    { $set: expect.objectContaining({ userId, sessionId: device.sessionId, active: true }) }, expect.objectContaining({ upsert: true }));
  expect(model.updateMany).toHaveBeenCalledWith(expect.objectContaining({ installationId: device.installationId }), { $set: { active: false } });
});

test('deleted users/rate-limited registrations cannot write tokens', async () => {
  const model = { updateMany: jest.fn(), findOneAndUpdate: jest.fn() };
  expect(await settings.registerDevice(userId, device, { model, userModel: { exists: async () => false } })).toEqual({ error: 'user_not_found' });
  expect(await settings.registerDevice(userId, device, { model, userModel: { exists: async () => true }, rateLimit: async () => false })).toEqual({ error: 'rate_limited' });
  expect(model.findOneAndUpdate).not.toHaveBeenCalled();
});

test('logout only deactivates the caller installation and exact login session', async () => {
  const model = { updateMany: jest.fn() };
  await settings.unregisterDevice(userId, device.installationId, device.sessionId, { model });
  expect(model.updateMany).toHaveBeenCalledWith({ userId, installationId: device.installationId, sessionId: device.sessionId }, { $set: { active: false } });
});

test('legacy migration is conditional; regular preference saves validate quiet hours', async () => {
  const userModel = { findById: () => ({ select() { return this; }, lean: async () => ({}) }), updateOne: jest.fn() };
  await settings.savePreferences(userId, { routine: { amOn: true } }, { userModel, migrate: true });
  expect(userModel.updateOne.mock.calls[0][0]).toEqual({ _id: userId, notificationPrefsUpdatedAt: null });
  userModel.updateOne.mockClear();
  expect(await settings.savePreferences(userId, { quietHours: { enabled: true, start: '07:00', end: '07:00' } }, { userModel }))
    .toEqual({ error: 'invalid_preferences' });
  expect(userModel.updateOne).not.toHaveBeenCalled();
});

test('snooze requires an owned delivered routine and reuses the same key on double taps', async () => {
  const row = { _id: 'b'.repeat(24), type: 'routine_am', data: { day: '2026-11-16' }, expiresAt: new Date('2026-11-16T10:00Z') };
  const model = { findOne: jest.fn(() => ({ lean: async () => row })) };
  const queue = jest.fn(async () => true);
  const now = new Date('2026-11-16T09:00Z');
  await settings.snooze(userId, row._id, { model, queue, now });
  expect(model.findOne.mock.calls[0][0]).toEqual(expect.objectContaining({ userId, _id: row._id, sentAt: { $ne: null } }));
  expect(queue).toHaveBeenCalledWith(expect.objectContaining({ dedupeKey: `snooze:${row._id}`, sendAt: new Date(+now + 15 * 60000) }));
  await expect(settings.snooze(userId, 'bad', { model, queue, now })).resolves.toEqual({ error: 'invalid_notification' });
});
