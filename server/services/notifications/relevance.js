const { preferences, routineComplete, localParts, zoneFor, TYPES, NUDGES, DAY, WEEK } = require('./policy');

// Both generation and delivery re-check reality. A reminder queued before a
// cancellation/completed routine must not survive just because it is in an outbox.
function reasonFor(row, context, now) {
  const { user, analysis, progress, booking, lastProgress, lastCheckIn, device, history = [] } = context;
  if (!user) return 'user_deleted';
  const prefs = preferences(user.notificationPrefs);
  const category = TYPES[row.type][0];
  if (category !== 'routine' && !prefs[category]) return 'category_off';
  if (+new Date(row.expiresAt) <= +now) return 'expired';
  const zone = zoneFor(user, device);
  const today = localParts(now, zone).date;
  if (row.type.startsWith('booking_')) {
    if (!booking || String(booking.userId) !== String(user._id)) return 'booking_gone';
    if (row.type === 'booking_cancelled') return booking.status === 'cancelled' ? null : 'booking_changed';
    if (row.type === 'booking_payment_issue') return booking.needsAttention && !booking.attentionHandledAt ? null : 'payment_resolved';
    if (row.type === 'booking_hold_expiring') return booking.status === 'pending_payment'
      && +new Date(booking.holdExpiresAt) > +now ? null : 'hold_ended';
    if (booking.status !== 'confirmed' || +new Date(booking.startsAt) <= +now) return 'booking_changed';
    if (row.data.startsAt && +new Date(row.data.startsAt) !== +new Date(booking.startsAt)) return 'booking_changed';
  }
  if (['routine_am', 'routine_pm'].includes(row.type)) {
    const period = row.type.endsWith('_am') ? 'am' : 'pm';
    if (!prefs.routine[`${period}On`]) return 'routine_off';
    if (!prefs.routine[`${period}Days`].includes(localParts(now, zone).weekday)) return 'schedule_changed';
    if (row.data.time !== prefs.routine[`${period}Time`] || row.data.day !== today) return 'schedule_changed';
    if (!analysis || (row.data.analysisId && String(analysis._id) !== row.data.analysisId)) return 'analysis_changed';
    if (routineComplete(analysis, progress, period, today)) return 'routine_complete';
  }
  if (['reading_ready', 'plan_updated', 'retake_monthly'].includes(row.type)
    && (!analysis || String(analysis._id) !== row.data.analysisId)) return 'analysis_changed';
  if (NUDGES.includes(row.type)) {
    if (!analysis) return 'no_analysis';
    const lastRoutine = lastProgress?.updatedAt || analysis.createdAt;
    if (row.type === 'routine_missed' && +now - +new Date(lastRoutine) < 3 * DAY) return 'routine_resumed';
    if (row.type === 'checkin_weekly' && +now - +new Date(lastCheckIn?.date || analysis.createdAt) < WEEK) return 'checkin_recent';
    if (row.type === 'retake_monthly' && +now - +new Date(analysis.createdAt) < 30 * DAY) return 'assessment_recent';
    if (row.type === 'retake_monthly' && context.reassessmentSent) return 'already_invited';
    const sent = history.filter(n => NUDGES.includes(n.type) && n.sentAt && +now - +new Date(n.sentAt) < WEEK);
    if (sent.some(n => localParts(new Date(n.sentAt), zone).date === today) || sent.length >= 2) return 'nudge_cap';
    if (row.type !== 'retake_monthly' && sent.some(n => n.type === row.type)) return 'weekly_cap';
  }
  return null;
}
module.exports = { reasonFor };
