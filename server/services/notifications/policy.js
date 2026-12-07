// Pure rules: no database or network calls. Dates always follow the user's zone,
// never the server clock's zone (the server may run outside Israel).
const TYPES = {
  message_new: ['messages', 'Messages'],
  booking_confirmed: ['appointments', 'Booking'],
  booking_cancelled: ['appointments', 'Booking'],
  booking_payment_issue: ['appointments', 'Messages'],
  booking_reminder_24h: ['appointments', 'Booking'],
  booking_reminder_2h: ['appointments', 'Booking'],
  booking_hold_expiring: ['appointments', 'Booking'],
  reading_ready: ['results', 'Profile'],
  plan_updated: ['results', 'Profile'],
  routine_am: ['routine', 'Home'],
  routine_pm: ['routine', 'Home'],
  routine_missed: ['encouragement', 'Home'],
  checkin_weekly: ['checkins', 'Home'],
  retake_monthly: ['reassessment', 'Settings'],
  test: ['results', 'Settings'],
};
const HOUR = 3600000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const NUDGES = ['routine_missed', 'checkin_weekly', 'retake_monthly'];
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const DEFAULTS = {
  messages: true, appointments: true, results: true,
  encouragement: true, checkins: true, reassessment: true,
  routine: { amOn: false, pmOn: false, amTime: '08:00', pmTime: '21:00',
    amDays: [0, 1, 2, 3, 4, 5, 6], pmDays: [0, 1, 2, 3, 4, 5, 6] },
  quietHours: { enabled: true, start: '22:00', end: '07:00' },
};

function preferences(value) {
  const p = value?.toObject ? value.toObject() : value || {};
  return { ...DEFAULTS, ...p, routine: { ...DEFAULTS.routine, ...p.routine },
    quietHours: { ...DEFAULTS.quietHours, ...p.quietHours } };
}

// Return dotted fields for an atomic partial update. Reject unknown keys rather
// than letting a malformed request silently change the user's intent.
function preferencePatch(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const out = {};
  for (const [key, value] of Object.entries(body)) {
    if (['messages', 'appointments', 'results', 'encouragement', 'checkins', 'reassessment'].includes(key)) {
      if (typeof value !== 'boolean') return null;
      out[`notificationPrefs.${key}`] = value;
    } else if (key === 'routine' || key === 'quietHours') {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
      const fields = key === 'routine'
        ? { amOn: 'boolean', pmOn: 'boolean', amTime: 'time', pmTime: 'time', amDays: 'days', pmDays: 'days' }
        : { enabled: 'boolean', start: 'time', end: 'time' };
      for (const [field, item] of Object.entries(value)) {
        const kind = fields[field];
        if (!kind || (kind === 'boolean' && typeof item !== 'boolean')
          || (kind === 'time' && (typeof item !== 'string' || !TIME.test(item)))
          || (kind === 'days' && (!Array.isArray(item) || item.length > 7
            || !item.every(d => Number.isInteger(d) && d >= 0 && d <= 6)
            || new Set(item).size !== item.length))) return null;
        out[`notificationPrefs.${key}.${field}`] = item;
      }
    } else return null;
  }
  return Object.keys(out).length ? out : null;
}

function validZone(zone) {
  if (typeof zone !== 'string' || zone.length > 100) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: zone }).format(); return true; } catch { return false; }
}
function zoneFor(user, device) {
  return [device?.timeZone, user?.timezone, 'Asia/Jerusalem'].find(validZone);
}
function localParts(now, zone) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).reduce((out, p) => ({ ...out, [p.type]: p.value }), {});
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  return { date, time: `${parts.hour}:${parts.minute}`,
    weekday: new Date(`${date}T12:00:00Z`).getUTCDay() };
}
function quietAt(now, zone, quiet) {
  if (!quiet.enabled || quiet.start === quiet.end) return false;
  const time = localParts(now, zone).time;
  return quiet.start < quiet.end ? time >= quiet.start && time < quiet.end
    : time >= quiet.start || time < quiet.end;
}
function quietUntil(now, zone, quiet) {
  if (!quietAt(now, zone, quiet)) return null;
  // Walk real minutes: this also handles a missing/repeated hour at DST changes.
  for (let ms = Math.floor(+now / 60000) * 60000 + 60000; ms <= +now + 26 * HOUR; ms += 60000) {
    const next = new Date(ms);
    if (!quietAt(next, zone, quiet)) return next;
  }
  return new Date(+now + DAY);
}

// Match the exact step NAMES used by Home, including generic unmatched product
// slots. The signature must match too, so yesterday's/old-plan ticks never suppress
// a reminder for a freshly edited routine.
function routineNames(analysis, period) {
  const products = analysis?.srProducts?.[period];
  return Array.isArray(products) && products.length
    ? products.map(s => s.sr_product_id ? s.sr_product_name : s.routine_category)
    : (analysis?.routine?.[period] || []).map(s => s?.name ?? '');
}
function routineSignature(analysis) {
  const text = JSON.stringify(['am', 'pm'].map(p => routineNames(analysis, p).map(n => n ?? '')));
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 0x01000193) >>> 0; }
  return hash.toString(16);
}
function routineComplete(analysis, progress, period, day) {
  const names = routineNames(analysis, period);
  return names.length > 0 && progress?.date === day && progress.routineKey === routineSignature(analysis)
    && names.every((_, i) => progress[period]?.includes(i));
}

module.exports = { TYPES, DEFAULTS, NUDGES, HOUR, DAY, WEEK, TIME, preferences, preferencePatch,
  validZone, zoneFor, localParts, quietAt, quietUntil, routineNames, routineSignature, routineComplete };
