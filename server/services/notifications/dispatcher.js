const { randomUUID } = require('crypto');
const Notification = require('../../models/Notification');
const NotificationConfig = require('../../models/NotificationConfig');
const DeviceToken = require('../../models/DeviceToken');
const Booking = require('../../models/Booking');
const ShopifyConsultationOrder = require('../../models/ShopifyConsultationOrder');
const { directBooking } = require('./appointments');
const { preferences, quietUntil, zoneFor, WEEK, NUDGES } = require('./policy');
const { render } = require('./templates');
const { reasonFor } = require('./relevance');
const { loadContext, generate } = require('./generators');
const sender = require('./sender');

let running = false;
async function dispatch({ now = new Date(), model = Notification, deviceModel = DeviceToken,
  configModel = NotificationConfig, contextLoader = loadContext, send = sender.send,
  bookingLoader = id => Booking.findById(id).lean(),
  orderLoader = id => ShopifyConsultationOrder.findOne({ orderId: id }).lean(),
  configured = sender.configuration().enabled } = {}) {
  if (!configured) return;
  const startedAt = Date.now();
  // One user is processed at a time: three nudge candidates cannot all observe the
  // same unused budget in this process. Atomic claims protect overlapping workers.
  for (let i = 0; i < 100; i += 1) {
    const claimId = randomUUID();
    const row = await model.findOneAndUpdate({ $or: [
      { status: 'queued', sendAt: { $lte: now } },
      { status: 'sending', claimedAt: { $lt: new Date(+now - 2 * 60000) } },
    ] }, { $set: { status: 'sending', claimedAt: now, claimId }, $inc: { attempts: 1 } },
    { new: true, sort: { sendAt: 1, _id: 1 } }).lean();
    if (!row) break;
    const finish = patch => model.updateOne({ _id: row._id, claimId },
      { $set: { ...patch, claimedAt: null, claimId: null } });
    try {
      const config = await configModel.findOne({ key: 'main' }).lean();
      if (!config?.enabled || config.types?.[row.type] === false) {
        await finish({ status: 'skipped', reason: 'disabled' }); continue;
      }
      const context = await contextLoader(row.userId, { now });
      context.history = await model.find({ userId: row.userId, type: { $in: NUDGES },
        _id: { $ne: row._id }, sentAt: { $gt: new Date(+now - WEEK) } })
        .select('type status sentAt').limit(100).lean();
      context.reassessmentSent = row.type === 'retake_monthly' && await model.exists({
        userId: row.userId, _id: { $ne: row._id }, type: 'retake_monthly',
        'data.analysisId': row.data.analysisId, sentAt: { $ne: null } });
      context.booking = row.data?.bookingId ? await bookingLoader(row.data.bookingId)
        : row.data?.orderId ? directBooking(await orderLoader(row.data.orderId), context.user) : null;
      const reason = reasonFor(row, context, now);
      if (reason) { await finish({ status: 'skipped', reason }); continue; }
      const devices = context.devices.filter(d => d.active);
      if (!devices.length) { await finish({ status: 'skipped', reason: 'no_device' }); continue; }
      const until = quietUntil(now, zoneFor(context.user, context.device), preferences(context.user.notificationPrefs).quietHours);
      if (until) {
        await finish(+until < +new Date(row.expiresAt)
          ? { status: 'queued', sendAt: until, reason: 'quiet_hours' }
          : { status: 'skipped', reason: 'quiet_expired' });
        continue;
      }
      let retry = false;
      const results = [...(row.results || [])];
      for (const device of devices) {
        // A provider success already recorded for this device SESSION is never
        // retried when another device had a transient error.
        const prior = results.find(r => r.deviceId === String(device._id) && r.sessionId === device.sessionId);
        if (prior?.ok || prior && !prior.retry) continue;
        // Re-check token ownership just before sending (logout/account switch may
        // have happened since loading context). Never send to a moved token.
        const current = await deviceModel.exists({ _id: device._id, userId: row.userId,
          sessionId: device.sessionId, active: true });
        if (!current) continue;
        const notification = { ...render(row, context.user.language || device.language, device), expiresAt: row.expiresAt };
        const outcome = await send(device, notification);
        const result = { deviceId: String(device._id), sessionId: device.sessionId,
          ok: Boolean(outcome.ok), retry: Boolean(outcome.retry), code: outcome.code };
        const index = results.findIndex(r => r.deviceId === result.deviceId && r.sessionId === result.sessionId);
        if (index >= 0) results[index] = result; else results.push(result);
        // Save after EACH device, so a later device failure does not lose success.
        if (outcome.ok && !row.sentAt) row.sentAt = now;
        await model.updateOne({ _id: row._id, claimId }, { $set: { results,
          sentAt: row.sentAt || null, claimedAt: new Date(+now + Date.now() - startedAt) } });
        if (outcome.dead) await deviceModel.updateOne({ _id: device._id, userId: row.userId,
          sessionId: device.sessionId }, { $set: { active: false } });
        retry ||= Boolean(outcome.retry);
      }
      if (retry && row.attempts < 4) {
        const minutes = [1, 5, 30][row.attempts - 1];
        await finish({ status: 'queued', results, sendAt: new Date(+now + minutes * 60000), reason: 'retry' });
      } else {
        const accepted = results.some(r => r.ok);
        await finish({ status: accepted ? 'sent' : 'failed', results, sentAt: accepted ? row.sentAt || now : null,
          reason: retry ? 'partial_retry_exhausted' : accepted ? null : 'delivery_failed' });
      }
    } catch {
      // Keep the claim for crash recovery instead of losing the queued event.
      // Raw exceptions may include provider credentials or private user content.
      console.error('Notification dispatch failed; claim will be retried');
    }
  }
}

async function sweep() {
  if (running || !sender.configuration().enabled) return;
  running = true;
  try { await generate(); await dispatch(); }
  finally { running = false; }
}
module.exports = { dispatch, sweep };
