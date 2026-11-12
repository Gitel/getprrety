const p = require('./policy');
const { COPY, render } = require('./templates');
const { dueRows, generate } = require('./generators');
const { reasonFor } = require('./relevance');
const User = require('../../models/User');
const Notification = require('../../models/Notification');

const now = new Date('2026-11-16T08:00:00Z');
const user = { _id: 'a'.repeat(24), notificationPrefs: { routine: { amOn: true } } };
const analysis = { _id: 'b'.repeat(24), createdAt: new Date('2026-10-01T08:00Z'),
  routine: { am: [{ name: 'Cleanse' }, { name: 'Protect' }], pm: [{ name: 'Cleanse' }] } };
const device = { timeZone: 'UTC' };
const context = { user, analysis, device };

test('defaults do not silently enable routines and older user records need no backfill', () => {
  const doc = new User({ email: 'a@example.test', passwordHash: 'hash' });
  expect(doc.notificationPrefs).toBeUndefined();
  expect(p.preferences(doc.notificationPrefs).routine.amOn).toBe(false);
  expect(p.preferences().quietHours).toEqual({ enabled: true, start: '22:00', end: '07:00' });
  expect(p.preferences({ routine: { amTime: '09:00' } }).routine.pmTime).toBe('21:00');
});

test.each([
  null, [], { unknown: true }, { messages: 'true' }, { routine: { amTime: '25:00' } },
  { routine: { amTime: '8:00' } }, { routine: { amDays: [7] } },
  { routine: { amDays: [1, 1] } }, { routine: { amDays: [1.5] } },
  { quietHours: { enabled: 1 } }, { quietHours: { start: '12:60' } },
])('reject invalid preference patch %#', body => expect(p.preferencePatch(body)).toBeNull());

test('preference patches preserve independent switches and use dotted atomic updates', () => {
  expect(p.preferencePatch({ messages: false, routine: { amDays: [], amOn: false } })).toEqual({
    'notificationPrefs.messages': false, 'notificationPrefs.routine.amDays': [], 'notificationPrefs.routine.amOn': false,
  });
});

test('local dates and quiet hours honor zones, crossing midnight and DST', () => {
  expect(p.localParts(new Date('2026-11-16T00:15Z'), 'America/Los_Angeles').date).toBe('2026-11-15');
  expect(p.validZone('not/a-zone')).toBe(false);
  expect(p.zoneFor({ timezone: 'Asia/Jerusalem' }, { timeZone: 'UTC' })).toBe('UTC');
  const quiet = { enabled: true, start: '22:00', end: '07:00' };
  expect(p.quietUntil(new Date('2026-11-01T05:30Z'), 'America/New_York', quiet).toISOString()).toBe('2026-11-01T12:00:00.000Z');
  expect(p.quietUntil(now, 'UTC', quiet)).toBeNull();
});

test('completion requires all current indices AND the matching plan and local date', () => {
  const progress = { date: '2026-11-16', routineKey: p.routineSignature(analysis), am: [0, 1], pm: [] };
  expect(p.routineComplete(analysis, progress, 'am', '2026-11-16')).toBe(true);
  expect(p.routineComplete(analysis, { ...progress, am: [0] }, 'am', progress.date)).toBe(false);
  expect(p.routineComplete(analysis, { ...progress, routineKey: 'old' }, 'am', progress.date)).toBe(false);
  expect(p.routineComplete(analysis, progress, 'am', '2026-11-17')).toBe(false);
  expect(p.routineComplete({ routine: { am: [] } }, progress, 'am', progress.date)).toBe(false);
});

test('product matched and unmatched names follow Home signature rules', () => {
  const a = { ...analysis, srProducts: { am: [{ sr_product_id: 'c'.repeat(24), sr_product_name: 'Cream' },
    { sr_product_id: null, routine_category: 'Protect' }] } };
  expect(p.routineNames(a, 'am')).toEqual(['Cream', 'Protect']);
});

test.each(Object.keys(p.TYPES))('template %s exists in both languages and excludes arbitrary content', type => {
  for (const language of ['en', 'he']) {
    expect(COPY[language][type]).toHaveLength(2);
    const notification = render({ _id: 'n1', userId: user._id, type,
      data: { body: 'PRIVATE_MESSAGE', score: 'PRIVATE_SCORE', name: 'PRIVATE_NAME' } }, language, { sessionId: 'session' });
    expect(JSON.stringify(notification)).not.toMatch(/PRIVATE/);
    expect(Object.values(notification.data).every(v => typeof v === 'string')).toBe(true);
  }
});

test('outbox has unique dedupe and 180-day retention indexes', () => {
  expect(Notification.schema.indexes()).toEqual(expect.arrayContaining([
    expect.arrayContaining([{ dedupeKey: 1 }, expect.objectContaining({ unique: true })]),
    expect.arrayContaining([{ createdAt: 1 }, expect.objectContaining({ expireAfterSeconds: 180 * 86400 })]),
  ]));
});

test('generator schedules selected AM days and recovers only the last hour', () => {
  expect(dueRows(context, now).filter(r => r.type === 'routine_am')).toHaveLength(1);
  expect(dueRows(context, new Date(+now + 61 * 60000)).filter(r => r.type === 'routine_am')).toHaveLength(0);
  const selected = { ...user, notificationPrefs: { routine: { amOn: true, amDays: [2] } } };
  expect(dueRows({ ...context, user: selected }, now)).toHaveLength(0); // Monday is not Tuesday.
});

test('DST repeated hour uses the same day key, and missing local times are never fabricated', () => {
  const c = { ...context, device: { timeZone: 'America/New_York' },
    user: { ...user, notificationPrefs: { routine: { amOn: true, amTime: '01:30' } } } };
  const first = dueRows(c, new Date('2026-11-01T05:30Z')).find(r => r.type === 'routine_am');
  const second = dueRows(c, new Date('2026-11-01T06:30Z')).find(r => r.type === 'routine_am');
  expect(first.dedupeKey).toBe(second.dedupeKey);
  c.user.notificationPrefs.routine.amTime = '02:30';
  expect(dueRows(c, new Date('2026-03-08T07:30Z')).some(r => r.type === 'routine_am')).toBe(false);
});

test('24h/2h appointment reminders and hold expiry use actual booking/payment times', () => {
  const booking = { _id: 'c'.repeat(24), userId: user._id, status: 'confirmed',
    startsAt: new Date(+now + 24 * p.HOUR), createdAt: new Date(+now - p.DAY) };
  expect(dueRows({ ...context, bookings: [booking] }, now).some(r => r.type === 'booking_reminder_24h')).toBe(true);
  expect(dueRows({ ...context, bookings: [{ ...booking, payment: { paidAt: new Date(+now + 1) } }] }, now)
    .some(r => r.type === 'booking_reminder_24h')).toBe(false);
  expect(dueRows({ ...context, bookings: [{ ...booking, startsAt: new Date(+now + 2 * p.HOUR) }] }, now)
    .some(r => r.type === 'booking_reminder_2h')).toBe(true);
  expect(dueRows({ ...context, bookings: [{ ...booking, status: 'pending_payment', holdExpiresAt: new Date(+now + 5 * 60000) }] }, now)
    .some(r => r.type === 'booking_hold_expiring')).toBe(true);
});

test('young analyses cannot consume the one-per-analysis reassessment key early', () => {
  const fresh = { ...analysis, createdAt: new Date('2026-11-15T00:00Z') };
  expect(dueRows({ ...context, analysis: fresh }, new Date('2026-11-16T11:00Z'))).toHaveLength(0);
});
test('a due monthly invitation gets priority over the two weekly nudges', () => {
  expect(dueRows(context, new Date('2026-11-16T11:00Z')).map(row => row.type))
    .toEqual(['retake_monthly', 'routine_missed', 'checkin_weekly']);
});
test('one account failure cannot prevent the remaining accounts from generating reminders', async () => {
  const users = [{ ...user, _id: 'bad' }, { ...user, _id: 'good' }];
  const userModel = { find: () => ({ sort() { return this; }, limit() { return this; }, lean: async () => users }) };
  const contextLoader = jest.fn(async id => {
    if (id === 'bad') throw new Error('unavailable');
    return { ...context, user: users[1] };
  });
  const queue = jest.fn(async () => true);
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await generate({ now, userModel, deviceModel: { distinct: async () => ['bad', 'good'] }, contextLoader, queue });
    expect(contextLoader).toHaveBeenCalledTimes(2);
    expect(queue).toHaveBeenCalledWith(expect.objectContaining({ userId: 'good', type: 'routine_am' }));
  } finally { error.mockRestore(); }
});

test('delivery rechecks completion, changed schedules, categories, cancellation and caps', () => {
  const row = dueRows(context, now).find(r => r.type === 'routine_am');
  const c = { ...context, progress: { date: '2026-11-16', routineKey: p.routineSignature(analysis), am: [0, 1] } };
  expect(reasonFor(row, c, now)).toBe('routine_complete');
  expect(reasonFor(row, { ...context, user: { ...user, notificationPrefs: { routine: { amOn: true, amTime: '09:00' } } } }, now)).toBe('schedule_changed');
  const event = { type: 'message_new', data: {}, expiresAt: new Date(+now + p.DAY) };
  expect(reasonFor(event, { ...context, user: { ...user, notificationPrefs: { messages: false } } }, now)).toBe('category_off');
  expect(reasonFor({ ...event, type: 'booking_reminder_24h' }, { ...context, booking: { userId: user._id, status: 'cancelled' } }, now)).toBe('booking_changed');
  const nudge = { ...event, type: 'routine_missed' };
  expect(reasonFor(nudge, { ...context, history: [{ type: 'checkin_weekly', status: 'sent', sentAt: now }] }, now)).toBe('nudge_cap');
  expect(reasonFor(nudge, { ...context, lastProgress: { updatedAt: now } }, now)).toBe('routine_resumed');
});
