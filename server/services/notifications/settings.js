const User = require('../../models/User');
const DeviceToken = require('../../models/DeviceToken');
const Notification = require('../../models/Notification');
const { consumeRateLimit } = require('../rateLimit');
const { preferences, preferencePatch, validZone } = require('./policy');
const { enqueue } = require('./enqueue');

const UUID = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
const OBJECT_ID = /^[a-f\d]{24}$/i;
function cleanDevice(body) {
  if (!body || !UUID.test(body.installationId) || !UUID.test(body.sessionId)
    || typeof body.token !== 'string' || body.token.length < 20 || body.token.length > 4096
    || /\s/.test(body.token) || !['android', 'ios'].includes(body.platform)
    || !validZone(body.timeZone) || !['en', 'he'].includes(body.language)) return null;
  return { installationId: body.installationId, sessionId: body.sessionId, token: body.token,
    platform: body.platform, timeZone: body.timeZone, language: body.language };
}
async function getPreferences(userId, { userModel = User } = {}) {
  const user = await userModel.findById(userId).select('notificationPrefs notificationPrefsUpdatedAt').lean();
  return user ? { prefs: preferences(user.notificationPrefs), configured: Boolean(user.notificationPrefsUpdatedAt) } : null;
}
async function savePreferences(userId, body, { userModel = User, migrate = false, now = new Date() } = {}) {
  const patch = preferencePatch(body);
  if (!patch) return { error: 'invalid_preferences' };
  const current = await getPreferences(userId, { userModel });
  if (!current) return { error: 'user_not_found' };
  const merged = preferences({ ...current.prefs, ...body, routine: { ...current.prefs.routine, ...body.routine },
    quietHours: { ...current.prefs.quietHours, ...body.quietHours } });
  if (merged.quietHours.enabled && merged.quietHours.start === merged.quietHours.end) return { error: 'invalid_preferences' };
  const filter = { _id: userId, ...(migrate ? { notificationPrefsUpdatedAt: null } : {}) };
  await userModel.updateOne(filter, { $set: { ...patch, notificationPrefsUpdatedAt: now } }, { runValidators: true });
  return getPreferences(userId, { userModel });
}
async function registerDevice(userId, body, { userModel = User, model = DeviceToken, rateLimit = consumeRateLimit, now = new Date() } = {}) {
  const clean = cleanDevice(body);
  if (!clean) return { error: 'invalid_device' };
  if (!await userModel.exists({ _id: userId })) return { error: 'user_not_found' };
  if (!await rateLimit('push_register', userId, 120)) return { error: 'rate_limited' };
  // Token rotation/account switching invalidates the previous installation session.
  // The unique token index prevents one token from belonging to two users.
  await model.updateMany({ installationId: clean.installationId,
    $or: [{ token: { $ne: clean.token } }, { sessionId: { $ne: clean.sessionId } }] }, { $set: { active: false } });
  await model.findOneAndUpdate({ token: clean.token }, { $set: { ...clean, userId, active: true, lastSeenAt: now } },
    { upsert: true, new: true, runValidators: true });
  return { ok: true };
}
async function unregisterDevice(userId, installationId, sessionId, { model = DeviceToken } = {}) {
  if (!UUID.test(installationId) || !UUID.test(sessionId)) return { error: 'invalid_device' };
  await model.updateMany({ userId, installationId, sessionId }, { $set: { active: false } });
  return { ok: true };
}
async function snooze(userId, notificationId, { model = Notification, queue = enqueue, now = new Date() } = {}) {
  if (!OBJECT_ID.test(notificationId)) return { error: 'invalid_notification' };
  const row = await model.findOne({ _id: notificationId, userId, type: { $in: ['routine_am', 'routine_pm'] },
    sentAt: { $ne: null }, expiresAt: { $gt: new Date(+now + 15 * 60000) } }).lean();
  if (!row) return { error: 'notification_unavailable' };
  const sendAt = new Date(+now + 15 * 60000);
  const queued = await queue({ userId, type: row.type, dedupeKey: `snooze:${row._id}`,
    data: row.data, sendAt, expiresAt: row.expiresAt });
  return queued ? { ok: true, sendAt } : { error: 'notifications_unavailable' };
}
module.exports = { cleanDevice, getPreferences, savePreferences, registerDevice, unregisterDevice, snooze };
