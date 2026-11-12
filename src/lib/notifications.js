import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Preferences } from '@capacitor/preferences';
import { api } from './api';
import { push } from './push';

const SETTINGS_KEY = 'ritualReminderSettings';
const IDS_KEY = 'ritualReminderNotificationIds';
export const supportsNotifications = () => Capacitor.isNativePlatform();
export const getNotificationPermission = () => push.permission();
export const requestNotificationPermission = () => push.permission(true);

export async function clearLocalReminders({ forget = false } = {}) {
  if (!supportsNotifications()) return;
  // Known legacy IDs also cover corrupt/missing saved ID lists. Only GetPretty's
  // old AM/PM schedules are cancelled; this cannot cancel another app's alerts.
  const ids = [1000, 2000].flatMap(base => Array.from({ length: 7 }, (_, day) => ({ id: base + day })));
  await LocalNotifications.cancel({ notifications: ids });
  await Preferences.remove({ key: IDS_KEY });
  if (forget) await Preferences.remove({ key: SETTINGS_KEY });
}

export async function loadNotificationPreferences() {
  let saved = await api.get('/api/notifications/prefs');
  if (!supportsNotifications()) return saved;
  const { value } = await Preferences.get({ key: SETTINGS_KEY });
  if (value) {
    // Keep legacy settings until both server migration AND cancellation succeed.
    // A failed network/plugin call can be safely retried next time.
    if (!saved.configured) saved = await api.post('/api/notifications/migrate', { routine: JSON.parse(value) });
    await clearLocalReminders({ forget: true });
  }
  return saved;
}

export async function loadReminderSchedule() {
  if (!supportsNotifications()) return { granted: false, settings: null, prefs: null };
  const [saved, granted] = await Promise.all([loadNotificationPreferences(), getNotificationPermission()]);
  return { granted, settings: saved.prefs.routine, prefs: saved.prefs };
}

export async function saveReminderSchedule(settings, controls = {}) {
  if (!supportsNotifications()) throw new Error('native_only');
  if (!await getNotificationPermission()) throw new Error('permission_required');
  const saved = await api.patch('/api/notifications/prefs', { ...controls, routine: settings });
  await clearLocalReminders({ forget: true });
  // Permission may have been enabled here moments ago: register immediately.
  if (!await push.refresh()) throw new Error('registration_failed');
  return saved.prefs;
}

// Account deletion must also remove legacy local reminders on this installation.
// Unlike clearLocalReminders(), the saved settings are forgotten EVEN IF the OS
// cancellation fails (and on the web): otherwise the next account to sign in on this
// phone would have the deleted user's old times migrated into it by
// loadNotificationPreferences(). A cancellation failure is still thrown so the
// delete screen can tell the user that local cleanup did not fully succeed.
export async function clearReminderSchedule() {
  try {
    await clearLocalReminders();
  } finally {
    await Promise.all([
      Preferences.remove({ key: SETTINGS_KEY }),
      Preferences.remove({ key: IDS_KEY }),
    ]);
  }
}

// Language switches update metadata; text is now rendered by the server at send time.
export async function rescheduleReminders() {
  try { return supportsNotifications() ? await push.refresh() : false; }
  catch { return false; }
}
export const snoozeRoutine = notificationId => api.post('/api/notifications/snooze', { notificationId });
