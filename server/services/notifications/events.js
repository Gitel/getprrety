const { enqueue } = require('./enqueue');
const User = require('../../models/User');
const { configuration } = require('./sender');

// Keep business services unaware of templates or push providers. Event payloads
// hold identifiers only; both hooks and later delivery can safely be retried.
async function bookingEvent(row, type, reference, queue = enqueue) {
  try {
    return await queue({ userId: row.userId, type, dedupeKey: `${type}:${row._id}:${reference || ''}`,
      data: { bookingId: String(row._id), startsAt: new Date(row.startsAt).toISOString() } });
  } catch { return false; }
}
async function messageEvent(row, queue = enqueue) {
  try {
    return await queue({ userId: row.userId, type: 'message_new', dedupeKey: `message_new:${row._id}` });
  } catch { return false; }
}
async function readingEvent(row, queue = enqueue) {
  try {
    return await queue({ userId: row.userId, type: 'reading_ready', dedupeKey: `reading_ready:${row._id}`,
      data: { analysisId: String(row._id) } });
  } catch { return false; }
}
async function planEvent(userId, analysisId, revision, queue = enqueue) {
  try {
    return await queue({ userId, type: 'plan_updated', dedupeKey: `plan_updated:${analysisId}:${revision}`,
      data: { analysisId: String(analysisId) } });
  } catch { return false; }
}
async function directAppointmentEvent(order, appointment, { userModel = User, queue = enqueue,
  enabled = configuration().enabled } = {}) {
  if (!enabled) return false;
  try {
    const user = await userModel.findOne({ email: order.email }).select('_id').lean();
    if (!user) return false; // payment may precede account creation/phone opt-in
    const type = appointment ? 'booking_confirmed' : 'booking_cancelled';
    const startsAt = new Date((appointment || order.appointment).startsAt).toISOString();
    return await queue({ userId: user._id, type, dedupeKey: `${type}:shopify:${order.orderId}:${startsAt}`,
      data: { orderId: order.orderId, startsAt } });
  } catch { return false; }
}
module.exports = { bookingEvent, messageEvent, readingEvent, planEvent, directAppointmentEvent };
