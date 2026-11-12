const { randomUUID } = require('crypto');
const Notification = require('../../models/Notification');
const NotificationConfig = require('../../models/NotificationConfig');
const DeviceToken = require('../../models/DeviceToken');
const User = require('../../models/User');
const { consumeRateLimit } = require('../rateLimit');
const { TYPES, preferences } = require('./policy');
const { configuration } = require('./sender');
const { enqueue } = require('./enqueue');

async function pageData(query, { model = Notification, configModel = NotificationConfig,
  deviceModel = DeviceToken, userModel = User } = {}) {
  const userId = typeof query.userId === 'string' && /^[a-f\d]{24}$/i.test(query.userId) ? query.userId : null;
  const type = Object.hasOwn(TYPES, query.type) ? query.type : '';
  const status = ['queued', 'sending', 'sent', 'failed', 'skipped'].includes(query.status) ? query.status : '';
  const filter = { ...(userId ? { userId } : {}), ...(type ? { type } : {}), ...(status ? { status } : {}) };
  const [config, rows, devices, user] = await Promise.all([
    configModel.findOne({ key: 'main' }).lean(),
    model.find(filter).select('userId type status reason attempts sentAt createdAt results').sort({ createdAt: -1 }).limit(200).lean(),
    userId ? deviceModel.find({ userId }).select('platform active timeZone lastSeenAt').limit(20).lean() : [],
    userId ? userModel.findById(userId).select('notificationPrefs').lean() : null,
  ]);
  return { config: config || { enabled: false, types: {} }, rows, devices,
    prefs: user ? preferences(user.notificationPrefs) : null, filter: { userId, type, status },
    types: Object.keys(TYPES), provider: configuration() };
}
async function saveConfig(body, { model = NotificationConfig } = {}) {
  const types = Object.fromEntries(Object.keys(TYPES).map(type => [type, body[`type_${type}`] === 'on']));
  await model.findOneAndUpdate({ key: 'main' }, { $set: { enabled: body.enabled === 'on', types } },
    { upsert: true, new: true, runValidators: true });
  return ['enabled', ...Object.keys(TYPES).map(type => `types.${type}`)];
}
async function queueTest(userId, adminEmail, { userModel = User, configModel = NotificationConfig,
  rateLimit = consumeRateLimit, queue = enqueue } = {}) {
  if (!/^[a-f\d]{24}$/i.test(userId)) return false;
  if (!configuration().enabled || !await userModel.exists({ _id: userId })) return false;
  const config = await configModel.findOne({ key: 'main' }).lean();
  if (!config?.enabled || config.types?.test === false || !await rateLimit('push_test', adminEmail, 10)) return false;
  return queue({ userId, type: 'test', dedupeKey: `test:${userId}:${randomUUID()}` });
}
module.exports = { pageData, saveConfig, queueTest };
