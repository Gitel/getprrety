const User = require('../../models/User');
const DeviceToken = require('../../models/DeviceToken');
const SkinAnalysis = require('../../models/SkinAnalysis');
const RoutineProgress = require('../../models/RoutineProgress');
const CheckIn = require('../../models/CheckIn');
const Booking = require('../../models/Booking');
const ShopifyConsultationOrder = require('../../models/ShopifyConsultationOrder');
const { directBooking } = require('./appointments');
const { enqueue } = require('./enqueue');
const { localParts, zoneFor, preferences, HOUR, DAY, WEEK } = require('./policy');

function dueRows(context, now) {
  const { user, device, analysis, bookings = [] } = context;
  const prefs = preferences(user.notificationPrefs);
  const rows = [];
  const userId = user._id;
  function add(type, key, sendAt, data, expiresAt = new Date(+sendAt + HOUR)) {
    if (+sendAt <= +now && +expiresAt > +now) rows.push({ userId, type,
      dedupeKey: `${type}:${key}`, data, sendAt, expiresAt });
  }
  for (const booking of bookings) {
    const start = new Date(booking.startsAt);
    const data = { ...(booking.orderId ? { orderId: booking.orderId } : { bookingId: String(booking._id) }), startsAt: start.toISOString() };
    if (booking.status === 'confirmed') {
      for (const hours of [24, 2]) {
        const due = new Date(+start - hours * HOUR);
        // A booking made too late must not immediately get an already-past reminder.
        if (+new Date(booking.payment?.paidAt || booking.createdAt) <= +due) {
          add(`booking_reminder_${hours}h`, `${booking._id}:${+start}`, due, data,
            new Date(Math.min(+start, +due + HOUR)));
        }
      }
    } else if (booking.status === 'pending_payment' && booking.holdExpiresAt) {
      const expiry = new Date(booking.holdExpiresAt);
      add('booking_hold_expiring', `${booking._id}:${+expiry}`, new Date(+expiry - 5 * 60000), data, expiry);
    }
  }
  if (!analysis) return rows;
  const zone = zoneFor(user, device);
  // Only look back one hour; restart/downtime must not dump stale routine alerts.
  // Walk actual minutes rather than subtracting timezone offsets (DST-safe).
  for (let minute = Math.floor(+now / 60000) * 60000 - 59 * 60000; minute <= +now; minute += 60000) {
    const due = new Date(minute);
    const local = localParts(due, zone);
    for (const period of ['am', 'pm']) {
      if (prefs.routine[`${period}On`] && prefs.routine[`${period}Days`].includes(local.weekday)
        && prefs.routine[`${period}Time`] === local.time) {
        add(`routine_${period}`, `${userId}:${local.date}`, due,
          { day: local.date, time: local.time, analysisId: String(analysis._id) });
      }
    }
    if (local.time === '11:00') {
      const data = { analysisId: String(analysis._id) };
      // Prioritize the one-off reassessment invitation. Otherwise the two weekly
      // nudges could consume the entire shared budget forever and starve it.
      if (+now - +new Date(analysis.createdAt) >= 30 * DAY) {
        add('retake_monthly', `${analysis._id}:${local.date}`, due, data);
      }
      // One candidate per date; the dispatcher applies completion/recency and the
      // shared daily/weekly nudge budget immediately before sending.
      if (+now - +new Date(context.lastProgress?.updatedAt || analysis.createdAt) >= 3 * DAY) {
        add('routine_missed', `${userId}:${local.date}`, due, data);
      }
      if (+now - +new Date(context.lastCheckIn?.date || analysis.createdAt) >= WEEK) {
        add('checkin_weekly', `${userId}:${local.date}`, due, data);
      }
    }
  }
  return rows;
}

async function loadContext(userId, { user, devices, now = new Date() } = {}) {
  const account = user || await User.findById(userId).lean();
  const phones = devices || await DeviceToken.find({ userId, active: true })
    .select('+token').sort({ lastSeenAt: -1 }).limit(20).lean();
  const device = phones[0];
  const day = localParts(now, zoneFor(account, device)).date;
  const [analysis, progress, lastProgress, lastCheckIn, bookings, directOrders] = await Promise.all([
    SkinAnalysis.findOne({ userId }).sort({ createdAt: -1 }).lean(),
    RoutineProgress.findOne({ userId, date: day }).lean(),
    RoutineProgress.findOne({ userId, $or: [{ 'am.0': { $exists: true } }, { 'pm.0': { $exists: true } }] })
      .sort({ updatedAt: -1 }).lean(),
    CheckIn.findOne({ userId }).sort({ date: -1 }).lean(),
    Booking.find({ userId, $or: [{ status: 'confirmed', startsAt: { $gt: now, $lte: new Date(+now + 25 * HOUR) } },
      { status: 'pending_payment', holdExpiresAt: { $gt: now } }] }).limit(20).lean(),
    account?.email ? ShopifyConsultationOrder.find({ email: account.email,
      'appointment.startsAt': { $gt: now, $lte: new Date(+now + 25 * HOUR) } }).limit(20).lean() : [],
  ]);
  return { user: account, devices: phones, device, analysis, progress, lastProgress, lastCheckIn,
    bookings: [...bookings, ...directOrders.map(order => directBooking(order, account)).filter(Boolean)] };
}

let cursor = null;
async function generate({ now = new Date(), queue = enqueue, contextLoader = loadContext,
  userModel = User, deviceModel = DeviceToken } = {}) {
  const activeIds = await deviceModel.distinct('userId', { active: true });
  const filter = { _id: { $in: activeIds, ...(cursor ? { $gt: cursor } : {}) } };
  const users = await userModel.find(filter).sort({ _id: 1 }).limit(200).lean();
  cursor = users.length === 200 ? users[users.length - 1]._id : null;
  for (const user of users) {
    try {
      const context = await contextLoader(user._id, { user, now });
      for (const row of dueRows(context, now)) await queue(row);
    } catch { console.error('Notification generation failed for one account'); }
  }
}
module.exports = { dueRows, loadContext, generate };
