import { test, expect } from './support/test.js';
import { openSettings, openMenu, tapMenuItem } from './support/nav.js';
import { nativeNotificationsInit } from './support/native-notifications.js';
import { USER } from './support/fixtures-data.js';

for (const lang of ['en', 'he']) {
  test.describe(`Phone notification settings (${lang})`, () => {
    test.use({ signedIn: true, lang });
    test.beforeEach(async ({ context }) => { await context.addInitScript(nativeNotificationsInit, {}); });

    test('native settings request permission and save categories, quiet hours and a routine', async ({ page, mock, t }) => {
      await page.addInitScript(() => { window.__notificationPermission = 'prompt'; });
      await openSettings(page, t);
      await page.getByText(t('settings:enableAction')).click();
      await expect(page.getByText(t('notifications:categoriesTitle'))).toBeVisible();
      await page.getByRole('switch', { name: t('notifications:categories.messages'), exact: true }).click();
      await page.getByLabel(t('notifications:quietStart')).fill('23:00');
      await page.getByText(t('settings:saveReminders'), { exact: true }).click();
      await expect(page.getByText(t('settings:saved'))).toBeVisible();
      const calls = mock.callsTo('PATCH', '/api/notifications/prefs');
      expect(calls).toHaveLength(1);
      expect(calls[0].body.messages).toBe(false);
      expect(calls[0].body.quietHours.start).toBe('23:00');
      expect(mock.callsTo('POST', '/api/notifications/devices').length).toBeGreaterThan(0);
      const nativeCalls = await page.evaluate(() => window.__nativeNotificationCalls);
      expect(nativeCalls.some(c => c.plugin === 'FirebaseMessaging' && c.method === 'requestPermissions')).toBe(true);
      for (const label of ['notifications:quietStart', 'notifications:quietEnd']) {
        const box = await page.getByLabel(t(label)).boundingBox();
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize().width);
      }
      if (test.info().project.name === 'mobile-chromium') {
        await page.getByText(t('settings:title'), { exact: true }).scrollIntoViewIfNeeded();
        await page.screenshot({ path: `.e2e-build/notifications-settings-${lang}.png`, fullPage: true });
      }
    });

    test('a cold-start tap waits for session restoration before opening Messages', async ({ page, mock, t }) => {
      const session = { userId: USER.id || USER._id, installationId: '00000000-0000-4000-8000-000000000001',
        sessionId: '00000000-0000-4000-8000-000000000002' };
      await page.addInitScript(session => {
        localStorage.setItem('CapacitorStorage.gp_push_session', JSON.stringify(session));
        localStorage.setItem('CapacitorStorage.gp_push_installation', session.installationId);
      }, session);
      mock.delay('GET', '/api/auth/me', 3000);
      await page.goto('/');
      await page.waitForFunction(() => window.__nativeNotificationCalls.some(c => c.eventName === 'notificationActionPerformed'));
      await expect(page.getByText(t('home:greeting.morning'))).toHaveCount(0);
      await page.evaluate(session => window.__emitNativeNotification('action', { type: 'message_new',
        userId: session.userId, sessionId: session.sessionId }), session);
      await expect(page.getByText(t('messages:title'), { exact: true })).toBeVisible();
    });

    test('failed preference loading cannot expose a save button with reset defaults', async ({ page, mock, t }) => {
      mock.override('GET', '/api/notifications/prefs', 500, { code: 'notifications_failed' });
      await openSettings(page, t);
      await expect(page.getByText(t('notifications:loadFailed'))).toBeVisible();
      await expect(page.getByText(t('settings:saveReminders'), { exact: true })).toHaveCount(0);
      expect(mock.callsTo('PATCH', '/api/notifications/prefs')).toHaveLength(0);
    });

    test('denied phone permission shows a visible explanation', async ({ page, t }) => {
      await page.addInitScript(() => { window.__notificationPermission = 'prompt'; window.__denyNotificationRequest = true; });
      await openSettings(page, t);
      await page.getByText(t('settings:enableAction')).click();
      await expect(page.getByRole('alert')).toContainText(t('notifications:permissionBody'));
      await expect(page.getByText(t('settings:saveReminders'), { exact: true })).toHaveCount(0);
    });

    test('invalid quiet hours show the save error and no false saved state', async ({ page, t }) => {
      await openSettings(page, t);
      await page.getByLabel(t('notifications:quietStart')).fill('25:00');
      await page.getByText(t('settings:saveReminders'), { exact: true }).click();
      await expect(page.getByRole('alert')).toContainText(t('notifications:invalidSettings'));
      await expect(page.getByText(t('settings:saved'), { exact: true })).toHaveCount(0);
    });

    test('an expired snooze shows a visible error', async ({ page, mock, t }) => {
      mock.override('POST', '/api/notifications/snooze', 400, { code: 'notification_unavailable' });
      await page.goto('/');
      await expect.poll(() => mock.callsTo('POST', '/api/notifications/devices').length).toBeGreaterThan(0);
      const registration = mock.callsTo('POST', '/api/notifications/devices')[0].body;
      await page.evaluate(registration => window.__emitNativeNotification('action', {
        type: 'routine_pm', nid: 'a'.repeat(24), userId: registration.userId, sessionId: registration.sessionId,
      }), registration);
      await page.getByText(t('notifications:snooze'), { exact: true }).click();
      await expect(page.getByRole('alert')).toContainText(t('notifications:snoozeFailed'));
      await expect(page.getByText(t('notifications:snoozed'))).toHaveCount(0);
    });

    test('a valid routine tap opens the routine with a working 15-minute snooze', async ({ page, mock, t }) => {
      await page.goto('/');
      await expect.poll(() => mock.callsTo('POST', '/api/notifications/devices').length).toBeGreaterThan(0);
      const registration = mock.callsTo('POST', '/api/notifications/devices')[0].body;
      const notificationId = 'a'.repeat(24);
      await page.evaluate(({ registration, notificationId }) => window.__emitNativeNotification('action', {
        type: 'routine_pm', nid: notificationId, userId: registration.userId, sessionId: registration.sessionId,
      }), { registration, notificationId });
      await expect(page.getByText(t('notifications:snooze'), { exact: true })).toBeVisible();
      await page.getByText(t('notifications:snooze'), { exact: true }).click();
      await expect(page.getByText(t('notifications:snoozed'))).toBeVisible();
      expect(mock.callsTo('POST', '/api/notifications/snooze')[0].body).toEqual({ notificationId });
    });

    test('a stale-account/session tap is ignored', async ({ page, mock, t }) => {
      await page.goto('/');
      await expect.poll(() => mock.callsTo('POST', '/api/notifications/devices').length).toBeGreaterThan(0);
      const registration = mock.callsTo('POST', '/api/notifications/devices')[0].body;
      await page.evaluate(registration => window.__emitNativeNotification('action', {
        type: 'message_new', userId: registration.userId, sessionId: 'a-stale-session',
      }), registration);
      await expect(page.getByText(t('home:greeting.morning'))).toBeVisible();
      await expect(page.getByText(t('messages:title'), { exact: true })).toHaveCount(0);
    });

    test('an Android foreground message has a banner that opens Messages', async ({ page, mock, t }) => {
      await page.goto('/');
      await expect.poll(() => mock.callsTo('POST', '/api/notifications/devices').length).toBeGreaterThan(0);
      const registration = mock.callsTo('POST', '/api/notifications/devices')[0].body;
      await page.evaluate(registration => window.__emitNativeNotification('received', {
        type: 'message_new', userId: registration.userId, sessionId: registration.sessionId,
      }), registration);
      await page.getByText(t('notifications:openNotification'), { exact: true }).click();
      await expect(page.getByText(t('messages:title'), { exact: true })).toBeVisible();
    });

    test('reassessment tap opens Settings and keeps the saved analysis', async ({ page, mock, t }) => {
      await page.goto('/');
      await expect.poll(() => mock.callsTo('POST', '/api/notifications/devices').length).toBeGreaterThan(0);
      const registration = mock.callsTo('POST', '/api/notifications/devices')[0].body;
      await page.evaluate(registration => window.__emitNativeNotification('action', {
        type: 'retake_monthly', userId: registration.userId, sessionId: registration.sessionId,
      }), registration);
      await expect(page.getByText(t('settings:title'), { exact: true })).toBeVisible();
      await openMenu(page, t);
      await tapMenuItem(page, t, 'menu:myRoutine');
      await expect(page.getByText(t('home:greeting.morning'))).toBeVisible();
      expect(mock.callsTo('POST', '/api/analysis')).toHaveLength(0);
    });

    test('logout deactivates the installation and clears provider notifications/session', async ({ page, mock, t }) => {
      await openSettings(page, t);
      await expect.poll(() => mock.callsTo('POST', '/api/notifications/devices').length).toBeGreaterThan(0);
      await page.getByText(t('settings:logout'), { exact: true }).click();
      await expect(page.getByText(t('auth:login.tagline'))).toBeVisible();
      expect(mock.calls.filter(c => c.method === 'DELETE' && c.path.startsWith('/api/notifications/devices/'))).toHaveLength(1);
      expect(await page.evaluate(() => localStorage.getItem('CapacitorStorage.gp_push_session'))).toBeNull();
      const calls = await page.evaluate(() => window.__nativeNotificationCalls);
      expect(calls.filter(c => c.plugin === 'FirebaseMessaging' && c.method === 'deleteToken').length).toBeGreaterThan(1);
    });
  });
}
