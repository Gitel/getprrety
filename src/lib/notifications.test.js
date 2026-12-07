// Server preferences replace local recurrence. Native plugins and HTTP are fakes;
// these tests never issue real phone notifications or database writes.
import { loadReminderSchedule, loadNotificationPreferences, saveReminderSchedule,
  clearLocalReminders, clearReminderSchedule, rescheduleReminders } from './notifications';
import { api } from './api';
import { push } from './push';
import { LocalNotifications } from '@capacitor/local-notifications';
const mockState = { native: true, prefs: {} };
jest.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => mockState.native } }));
jest.mock('@capacitor/local-notifications', () => ({ LocalNotifications: { cancel: jest.fn() } }));
jest.mock('@capacitor/preferences', () => ({ Preferences: {
  get: jest.fn(async ({ key }) => ({ value: mockState.prefs[key] || null })),
  remove: jest.fn(async ({ key }) => { delete mockState.prefs[key]; }),
} }));
jest.mock('./api', () => ({ api: { get: jest.fn(), post: jest.fn(), patch: jest.fn() } }));
jest.mock('./push', () => ({ push: { permission: jest.fn(), refresh: jest.fn() } }));
const routine = { amOn: true, pmOn: false, amTime: '08:00', pmTime: '21:00', amDays: [1], pmDays: [1] };
beforeEach(() => {
  jest.clearAllMocks();
  mockState.native = true; mockState.prefs = {};
  push.permission.mockResolvedValue(true); push.refresh.mockResolvedValue(true);
  api.get.mockResolvedValue({ prefs: { routine }, configured: true });
  api.post.mockResolvedValue({ prefs: { routine }, configured: true });
  api.patch.mockResolvedValue({ prefs: { routine }, configured: true });
  LocalNotifications.cancel.mockResolvedValue();
});

test('web offers no native reminders and does not request native permissions', async () => {
  mockState.native = false;
  expect(await loadReminderSchedule()).toEqual({ granted: false, settings: null, prefs: null });
  expect(api.get).not.toHaveBeenCalled();
  expect(push.permission).not.toHaveBeenCalled();
});
test('saved settings load from the account, not an installation-specific schedule', async () => {
  expect(await loadReminderSchedule()).toEqual({ granted: true, settings: routine, prefs: { routine } });
});
test('legacy times/days migrate only if the account is unconfigured, then all old IDs are cancelled', async () => {
  api.get.mockResolvedValue({ configured: false, prefs: { routine: {} } });
  mockState.prefs.ritualReminderSettings = JSON.stringify(routine);
  await loadNotificationPreferences();
  expect(api.post).toHaveBeenCalledWith('/api/notifications/migrate', { routine });
  const notifications = LocalNotifications.cancel.mock.calls[0][0].notifications;
  expect(notifications).toHaveLength(14);
  expect(notifications).toContainEqual({ id: 2006 });
  expect(mockState.prefs.ritualReminderSettings).toBeUndefined();
});
test('a second phone cannot overwrite already-configured account settings', async () => {
  mockState.prefs.ritualReminderSettings = JSON.stringify({ ...routine, amTime: '11:00' });
  await loadNotificationPreferences();
  expect(api.post).not.toHaveBeenCalled();
  expect(LocalNotifications.cancel).toHaveBeenCalledTimes(1);
});
test('a failed migration preserves legacy settings and does not cancel the alarms', async () => {
  api.get.mockResolvedValue({ configured: false });
  api.post.mockRejectedValue(new Error('offline'));
  mockState.prefs.ritualReminderSettings = JSON.stringify(routine);
  await expect(loadNotificationPreferences()).rejects.toThrow('offline');
  expect(LocalNotifications.cancel).not.toHaveBeenCalled();
  expect(mockState.prefs.ritualReminderSettings).toBeTruthy();
});
test('failed cancellation keeps migration data for recovery', async () => {
  mockState.prefs.ritualReminderSettings = JSON.stringify(routine);
  LocalNotifications.cancel.mockRejectedValueOnce(new Error('plugin'));
  await expect(loadNotificationPreferences()).rejects.toThrow('plugin');
  expect(mockState.prefs.ritualReminderSettings).toBeTruthy();
});
test('saving preferences also registers a just-enabled phone and never schedules local recurrence', async () => {
  await saveReminderSchedule(routine, { messages: false });
  expect(api.patch).toHaveBeenCalledWith('/api/notifications/prefs', { routine, messages: false });
  expect(push.refresh).toHaveBeenCalledTimes(1);
});
test('permission or registration failure cannot show a false save success', async () => {
  push.permission.mockResolvedValueOnce(false);
  await expect(saveReminderSchedule(routine)).rejects.toThrow('permission_required');
  expect(api.patch).not.toHaveBeenCalled();
  push.refresh.mockResolvedValueOnce(false);
  await expect(saveReminderSchedule(routine)).rejects.toThrow('registration_failed');
});
test('logout clears legacy settings and language refresh remains best-effort', async () => {
  mockState.prefs.ritualReminderSettings = '{}';
  await clearLocalReminders({ forget: true });
  expect(mockState.prefs.ritualReminderSettings).toBeUndefined();
  push.refresh.mockRejectedValueOnce(new Error('offline'));
  await expect(rescheduleReminders()).resolves.toBe(false);
});

describe('account deletion reminder cleanup', () => {
  beforeEach(() => {
    mockState.prefs.ritualReminderSettings = JSON.stringify(routine);
    mockState.prefs.ritualReminderNotificationIds = '[1001,2002]';
  });
  test('cancels all legacy AM/PM reminder IDs and removes both preference keys', async () => {
    await clearReminderSchedule();
    const notifications = LocalNotifications.cancel.mock.calls[0][0].notifications;
    expect(notifications).toHaveLength(14);
    expect(notifications).toContainEqual({ id: 1001 });
    expect(notifications).toContainEqual({ id: 2002 });
    expect(mockState.prefs).toEqual({});
  });
  test('clears browser preferences without calling native cancellation', async () => {
    mockState.native = false;
    await clearReminderSchedule();
    expect(mockState.prefs).toEqual({});
    expect(LocalNotifications.cancel).not.toHaveBeenCalled();
  });
  test('clears saved preferences but reports an OS cancellation failure', async () => {
    LocalNotifications.cancel.mockRejectedValueOnce(new Error('native failure'));
    await expect(clearReminderSchedule()).rejects.toThrow('native failure');
    expect(mockState.prefs).toEqual({});
  });
});
