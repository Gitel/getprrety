const { dispatch } = require('./dispatcher');
const { enqueue } = require('./enqueue');
const { DAY } = require('./policy');

const now = new Date('2026-11-16T12:00:00Z');
const userId = 'a'.repeat(24);
const analysis = { _id: 'b'.repeat(24), createdAt: new Date(+now - 40 * DAY), routine: { am: [{ name: 'Cleanse' }] } };
const phone = { _id: 'device1', userId, sessionId: 'session1', language: 'en', active: true,
  timeZone: 'UTC', lastSeenAt: now, token: 'PRIVATE' };
const query = result => ({ lean: async () => result, select() { return this; }, limit() { return this; } });

// In-memory persistence implements the atomic claim, but never opens MongoDB.
function fixture(types = ['message_new'], prefs = {}) {
  const rows = types.map((type, i) => ({ _id: String(i), userId, type, data: { analysisId: analysis._id },
    status: 'queued', sendAt: now, expiresAt: new Date(+now + DAY), attempts: 0, results: [] }));
  const model = {
    findOneAndUpdate: jest.fn((_filter, update) => {
      const row = rows.find(r => (r.status === 'queued' && +r.sendAt <= +now)
        || (r.status === 'sending' && +r.claimedAt < +now - 2 * 60000));
      if (row) { Object.assign(row, update.$set); row.attempts += 1; }
      return query(row ? { ...row } : null);
    }),
    find: jest.fn(filter => query(rows.filter(r => r._id !== filter._id.$ne && r.sentAt && +r.sentAt > +now - 7 * DAY))),
    exists: jest.fn(async filter => rows.some(r => r._id !== filter._id.$ne && r.type === filter.type && r.sentAt)),
    updateOne: jest.fn(async (filter, update) => {
      const row = rows.find(r => r._id === filter._id && r.claimId === filter.claimId);
      if (row) Object.assign(row, update.$set);
      return { matchedCount: row ? 1 : 0 };
    }),
  };
  const context = { user: { _id: userId, language: 'en', notificationPrefs: { quietHours: { enabled: false }, ...prefs } },
    analysis, devices: [phone], device: phone };
  const options = { now, model, configured: true,
    configModel: { findOne: () => query({ enabled: true, types: {} }) },
    deviceModel: { exists: jest.fn(async () => true), updateOne: jest.fn(async () => ({})) },
    contextLoader: jest.fn(async () => ({ ...context })), send: jest.fn(async () => ({ ok: true, code: 'ACCEPTED' })),
    bookingLoader: jest.fn(),
  };
  return { rows, model, context, options };
}

test('overlapping dispatchers atomically claim one notification only once', async () => {
  const f = fixture();
  await Promise.all([dispatch(f.options), dispatch(f.options)]);
  expect(f.options.send).toHaveBeenCalledTimes(1);
  expect(f.rows[0].status).toBe('sent');
  expect(f.rows[0].results[0]).toEqual({ deviceId: phone._id, sessionId: phone.sessionId, ok: true, retry: false, code: 'ACCEPTED' });
});

test.each(['global', 'type', 'category', 'deleted', 'expired', 'no_device'])('skip rule: %s', async reason => {
  const f = fixture();
  if (reason === 'global') f.options.configModel.findOne = () => query({ enabled: false });
  if (reason === 'type') f.options.configModel.findOne = () => query({ enabled: true, types: { message_new: false } });
  if (reason === 'category') f.context.user.notificationPrefs.messages = false;
  if (reason === 'deleted') f.context.user = null;
  if (reason === 'expired') f.rows[0].expiresAt = now;
  if (reason === 'no_device') f.context.devices = [];
  await dispatch(f.options);
  expect(f.options.send).not.toHaveBeenCalled();
  expect(f.rows[0].status).toBe('skipped');
});

test('quiet hours defer a message and expire a short-lived routine candidate', async () => {
  const f = fixture();
  f.context.user.notificationPrefs.quietHours = { enabled: true, start: '11:00', end: '13:00' };
  await dispatch(f.options);
  expect(f.options.send).not.toHaveBeenCalled();
  expect(f.rows[0].status).toBe('queued');
  expect(f.rows[0].sendAt.toISOString()).toBe('2026-11-16T13:00:00.000Z');
  const g = fixture();
  g.context.user.notificationPrefs.quietHours = f.context.user.notificationPrefs.quietHours;
  g.rows[0].expiresAt = new Date(+now + 60000);
  await dispatch(g.options);
  expect(g.rows[0].reason).toBe('quiet_expired');
});

test('partial failures retry only the failed device, preserving prior successes', async () => {
  const f = fixture();
  f.context.devices = [phone, { ...phone, _id: 'device2', sessionId: 'session2' }];
  f.options.send.mockResolvedValueOnce({ ok: true, code: 'ACCEPTED' })
    .mockResolvedValueOnce({ ok: false, retry: true, code: 'UNAVAILABLE' });
  await dispatch(f.options);
  expect(f.rows[0].status).toBe('queued');
  expect(f.rows[0].results[0].ok).toBe(true);
  expect(f.rows[0].sentAt).toEqual(now); // this already consumes the nudge budget, if applicable
  f.rows[0].sendAt = now;
  f.options.send.mockClear().mockResolvedValue({ ok: true, code: 'ACCEPTED' });
  await dispatch(f.options);
  expect(f.options.send).toHaveBeenCalledTimes(1);
  expect(f.options.send.mock.calls[0][0]._id).toBe('device2');
  expect(f.rows[0].status).toBe('sent');
});

test('invalid tokens deactivate and logout/account transfer prevents sending', async () => {
  const f = fixture();
  f.options.send.mockResolvedValue({ ok: false, dead: true, code: 'UNREGISTERED' });
  await dispatch(f.options);
  expect(f.options.deviceModel.updateOne).toHaveBeenCalledWith(expect.objectContaining({ userId, sessionId: phone.sessionId }),
    { $set: { active: false } });
  const g = fixture();
  g.options.deviceModel.exists.mockResolvedValue(false);
  await dispatch(g.options);
  expect(g.options.send).not.toHaveBeenCalled();
});

test('daily cap is shared across encouragement, check-in and reassessment', async () => {
  const f = fixture(['routine_missed', 'checkin_weekly', 'retake_monthly']);
  await dispatch(f.options);
  expect(f.options.send).toHaveBeenCalledTimes(1);
  expect(f.rows.map(r => r.status)).toEqual(['sent', 'skipped', 'skipped']);
});

test('enqueue uses insert-only dedupe and cannot fail the calling business operation', async () => {
  const model = { updateOne: jest.fn(async () => ({})) };
  const event = { userId, type: 'message_new', dedupeKey: 'event1', data: {} };
  await enqueue(event, { model, enabled: true });
  expect(model.updateOne).toHaveBeenCalledWith({ dedupeKey: 'event1' },
    { $setOnInsert: expect.objectContaining({ userId, status: 'queued' }) }, expect.objectContaining({ upsert: true }));
  model.updateOne.mockRejectedValue({ code: 11000 });
  await expect(enqueue(event, { model, enabled: true })).resolves.toBe(false);
  model.updateOne.mockClear();
  await enqueue(event, { model, enabled: false });
  expect(model.updateOne).not.toHaveBeenCalled();
});
