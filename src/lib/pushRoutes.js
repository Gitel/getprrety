// Never trust a screen name/params supplied by a notification. Known type keys
// map to a small fixed set of routes; a tap can never start a destructive retake.
export function notificationTarget(data) {
  const routes = {
    message_new: 'Messages', booking_payment_issue: 'Messages',
    booking_confirmed: 'Booking', booking_cancelled: 'Booking',
    booking_reminder_24h: 'Booking', booking_reminder_2h: 'Booking', booking_hold_expiring: 'Booking',
    reading_ready: 'Profile', plan_updated: 'Profile', routine_missed: 'Home',
    retake_monthly: 'Settings', test: 'Settings',
  };
  if (!data || typeof data.type !== 'string') return null;
  if (['routine_am', 'routine_pm'].includes(data.type)) {
    return { name: 'Home', params: { period: data.type === 'routine_am' ? 'am' : 'pm',
      notificationId: /^[a-f\d]{24}$/i.test(data.nid || '') ? data.nid : null } };
  }
  if (data.type === 'checkin_weekly') return { name: 'Home', params: { checkIn: true } };
  const name = Object.prototype.hasOwnProperty.call(routes, data.type) ? routes[data.type] : null;
  return name ? { name, params: {} } : null;
}
