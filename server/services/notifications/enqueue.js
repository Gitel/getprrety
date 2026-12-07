const Notification = require('../../models/Notification');
const { TYPES, DAY } = require('./policy');

// Hooks await this bounded, failure-isolated entry point AFTER their business
// write succeeds. A notification failure must not turn a paid booking into an error.
async function enqueue({ userId, type, dedupeKey, data = {}, sendAt = new Date(), expiresAt }, {
  model = Notification, enabled = ['1', 'true'].includes(process.env.PUSH_ENABLED),
} = {}) {
  if (!enabled || !userId || !Object.hasOwn(TYPES, type)) return false;
  try {
    await model.updateOne({ dedupeKey }, { $setOnInsert: { userId, type, dedupeKey, data,
      sendAt, expiresAt: expiresAt || new Date(+sendAt + DAY), status: 'queued' } },
    { upsert: true, maxTimeMS: 2000 });
    return true;
  } catch (error) {
    if (error?.code !== 11000) console.error(`Notification enqueue failed (${type})`);
    return false;
  }
}
module.exports = { enqueue };
