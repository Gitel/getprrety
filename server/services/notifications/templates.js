const { TYPES } = require('./policy');

// Lock screens are public: never include a message body, skin concern, score,
// product, name or other analysis fields. Only these fixed translations are sent.
const COPY = {
  en: {
    message_new: ['New message', 'Your clinic sent you a message.'],
    booking_confirmed: ['Consultation confirmed', 'Your appointment is confirmed. Open the app for details.'],
    booking_cancelled: ['Consultation cancelled', 'Your appointment was cancelled. Open the app for details.'],
    booking_payment_issue: ['Payment needs attention', 'The clinic needs to check your booking payment. Open Messages for help.'],
    booking_reminder_24h: ['Your consultation is coming up', 'Your appointment is in about 24 hours. Open the app for details.'],
    booking_reminder_2h: ['Consultation soon', 'Your appointment is in about 2 hours. Open the app for details.'],
    booking_hold_expiring: ['Your booking hold ends soon', 'Open your booking to finish payment before the hold expires.'],
    reading_ready: ['Your skin reading is ready', 'Open the app to see your results.'],
    plan_updated: ['Your plan was updated', 'Your clinic updated your skincare plan. Open the app to see it.'],
    routine_am: ['Morning ritual', 'A few minutes for yourself? Your morning routine is waiting.'],
    routine_pm: ['Evening ritual', 'Time to wind down with your evening skincare routine.'],
    routine_missed: ['A little time for yourself', 'Pick up your skincare routine when you are ready.'],
    checkin_weekly: ['How is your skin feeling?', 'Take a moment for your weekly check-in.'],
    retake_monthly: ['Ready for a fresh check-in?', 'You can repeat your assessment to review your routine.'],
    test: ['Get Pretty notifications', 'Your phone is connected to Get Pretty.'],
  },
  he: {
    message_new: ['\u05d4\u05d5\u05d3\u05e2\u05d4 \u05d7\u05d3\u05e9\u05d4', '\u05d4\u05ea\u05e7\u05d1\u05dc\u05d4 \u05d4\u05d5\u05d3\u05e2\u05d4 \u05de\u05d4\u05e7\u05dc\u05d9\u05e0\u05d9\u05e7\u05d4.'],
    booking_confirmed: ['\u05d4\u05d9\u05d9\u05e2\u05d5\u05e5 \u05d0\u05d5\u05e9\u05e8', '\u05d4\u05ea\u05d5\u05e8 \u05d0\u05d5\u05e9\u05e8. \u05d4\u05e4\u05e8\u05d8\u05d9\u05dd \u05d4\u05de\u05dc\u05d0\u05d9\u05dd \u05d1\u05d0\u05e4\u05dc\u05d9\u05e7\u05e6\u05d9\u05d4.'],
    booking_cancelled: ['\u05d4\u05d9\u05d9\u05e2\u05d5\u05e5 \u05d1\u05d5\u05d8\u05dc', '\u05d4\u05ea\u05d5\u05e8 \u05d1\u05d5\u05d8\u05dc. \u05d4\u05e4\u05e8\u05d8\u05d9\u05dd \u05d4\u05de\u05dc\u05d0\u05d9\u05dd \u05d1\u05d0\u05e4\u05dc\u05d9\u05e7\u05e6\u05d9\u05d4.'],
    booking_payment_issue: ['\u05d4\u05ea\u05e9\u05dc\u05d5\u05dd \u05d3\u05d5\u05e8\u05e9 \u05d1\u05d3\u05d9\u05e7\u05d4', '\u05d4\u05e7\u05dc\u05d9\u05e0\u05d9\u05e7\u05d4 \u05e6\u05e8\u05d9\u05db\u05d4 \u05dc\u05d1\u05d3\u05d5\u05e7 \u05d0\u05ea \u05d4\u05ea\u05e9\u05dc\u05d5\u05dd. \u05d0\u05e4\u05e9\u05e8 \u05dc\u05e4\u05e0\u05d5\u05ea \u05d3\u05e8\u05da \u05d4\u05d4\u05d5\u05d3\u05e2\u05d5\u05ea.'],
    booking_reminder_24h: ['\u05d4\u05d9\u05d9\u05e2\u05d5\u05e5 \u05de\u05ea\u05e7\u05e8\u05d1', '\u05d4\u05ea\u05d5\u05e8 \u05d1\u05e2\u05d5\u05d3 \u05db-24 \u05e9\u05e2\u05d5\u05ea. \u05d4\u05e4\u05e8\u05d8\u05d9\u05dd \u05d4\u05de\u05dc\u05d0\u05d9\u05dd \u05d1\u05d0\u05e4\u05dc\u05d9\u05e7\u05e6\u05d9\u05d4.'],
    booking_reminder_2h: ['\u05d4\u05d9\u05d9\u05e2\u05d5\u05e5 \u05d1\u05e7\u05e8\u05d5\u05d1', '\u05d4\u05ea\u05d5\u05e8 \u05d1\u05e2\u05d5\u05d3 \u05db\u05e9\u05e2\u05ea\u05d9\u05d9\u05dd. \u05d4\u05e4\u05e8\u05d8\u05d9\u05dd \u05d4\u05de\u05dc\u05d0\u05d9\u05dd \u05d1\u05d0\u05e4\u05dc\u05d9\u05e7\u05e6\u05d9\u05d4.'],
    booking_hold_expiring: ['\u05e9\u05de\u05d9\u05e8\u05ea \u05d4\u05ea\u05d5\u05e8 \u05de\u05e1\u05ea\u05d9\u05d9\u05de\u05ea \u05d1\u05e7\u05e8\u05d5\u05d1', '\u05d0\u05e4\u05e9\u05e8 \u05dc\u05e4\u05ea\u05d5\u05d7 \u05d0\u05ea \u05d4\u05d4\u05d6\u05de\u05e0\u05d4 \u05d5\u05dc\u05d4\u05e9\u05dc\u05d9\u05dd \u05d0\u05ea \u05d4\u05ea\u05e9\u05dc\u05d5\u05dd \u05dc\u05e4\u05e0\u05d9 \u05e1\u05d9\u05d5\u05dd \u05d4\u05e9\u05de\u05d9\u05e8\u05d4.'],
    reading_ready: ['\u05ea\u05d5\u05e6\u05d0\u05d5\u05ea \u05d4\u05e0\u05d9\u05ea\u05d5\u05d7 \u05de\u05d5\u05db\u05e0\u05d5\u05ea', '\u05d0\u05e4\u05e9\u05e8 \u05dc\u05e8\u05d0\u05d5\u05ea \u05d0\u05ea \u05d4\u05ea\u05d5\u05e6\u05d0\u05d5\u05ea \u05d1\u05d0\u05e4\u05dc\u05d9\u05e7\u05e6\u05d9\u05d4.'],
    plan_updated: ['\u05ea\u05d5\u05db\u05e0\u05d9\u05ea \u05d4\u05d8\u05d9\u05e4\u05d5\u05d7 \u05e2\u05d5\u05d3\u05db\u05e0\u05d4', '\u05d4\u05e7\u05dc\u05d9\u05e0\u05d9\u05e7\u05d4 \u05e2\u05d3\u05db\u05e0\u05d4 \u05d0\u05ea \u05d4\u05ea\u05d5\u05db\u05e0\u05d9\u05ea. \u05d4\u05e4\u05e8\u05d8\u05d9\u05dd \u05d1\u05d0\u05e4\u05dc\u05d9\u05e7\u05e6\u05d9\u05d4.'],
    routine_am: ['\u05e9\u05d2\u05e8\u05ea \u05d1\u05d5\u05e7\u05e8', '\u05db\u05de\u05d4 \u05d3\u05e7\u05d5\u05ea \u05dc\u05e2\u05e6\u05de\u05da? \u05e9\u05d2\u05e8\u05ea \u05d4\u05d1\u05d5\u05e7\u05e8 \u05de\u05d7\u05db\u05d4 \u05dc\u05da.'],
    routine_pm: ['\u05e9\u05d2\u05e8\u05ea \u05e2\u05e8\u05d1', '\u05d6\u05de\u05df \u05dc\u05d4\u05d9\u05e8\u05d2\u05e2 \u05e2\u05dd \u05e9\u05d2\u05e8\u05ea \u05d8\u05d9\u05e4\u05d5\u05d7 \u05d4\u05e2\u05e8\u05d1.'],
    routine_missed: ['\u05e7\u05e6\u05ea \u05d6\u05de\u05df \u05dc\u05e2\u05e6\u05de\u05da', '\u05d0\u05e4\u05e9\u05e8 \u05dc\u05d7\u05d6\u05d5\u05e8 \u05dc\u05e9\u05d2\u05e8\u05ea \u05d4\u05d8\u05d9\u05e4\u05d5\u05d7 \u05d1\u05e7\u05e6\u05d1 \u05e9\u05dc\u05da.'],
    checkin_weekly: ['\u05d0\u05d9\u05da \u05d4\u05e2\u05d5\u05e8 \u05de\u05e8\u05d2\u05d9\u05e9?', '\u05d6\u05de\u05df \u05dc\u05d1\u05d3\u05d9\u05e7\u05d4 \u05d4\u05e9\u05d1\u05d5\u05e2\u05d9\u05ea \u05d4\u05e7\u05e6\u05e8\u05d4.'],
    retake_monthly: ['\u05d6\u05de\u05df \u05dc\u05d1\u05d3\u05d9\u05e7\u05d4 \u05d7\u05d3\u05e9\u05d4?', '\u05d0\u05e4\u05e9\u05e8 \u05dc\u05d7\u05d6\u05d5\u05e8 \u05e2\u05dc \u05d4\u05e9\u05d0\u05dc\u05d5\u05df \u05d5\u05dc\u05d1\u05d7\u05d5\u05df \u05d0\u05ea \u05e9\u05d2\u05e8\u05ea \u05d4\u05d8\u05d9\u05e4\u05d5\u05d7.'],
    test: ['\u05d4\u05ea\u05e8\u05d0\u05d5\u05ea Get Pretty', '\u05d4\u05d8\u05dc\u05e4\u05d5\u05df \u05de\u05d7\u05d5\u05d1\u05e8 \u05dc\u05d4\u05ea\u05e8\u05d0\u05d5\u05ea \u05e9\u05dc Get Pretty.'],
  },
};

function render(row, language, device) {
  const [title, body] = COPY[language === 'en' ? 'en' : 'he'][row.type];
  const params = row.type === 'routine_am' ? { period: 'am' }
    : row.type === 'routine_pm' ? { period: 'pm' }
      : row.type === 'checkin_weekly' ? { checkIn: true } : {};
  return { title, body, category: TYPES[row.type][0], data: {
    type: row.type, nid: String(row._id), userId: String(row.userId),
    sessionId: device.sessionId, params: JSON.stringify(params),
  } };
}
module.exports = { COPY, render };
