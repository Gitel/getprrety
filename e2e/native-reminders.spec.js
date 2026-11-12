// Exercise the actual Settings screen with a fake Android Capacitor bridge. React Native
// Web still reports "web" here, just as it does inside the packaged Android app.
// This verifies JavaScript behavior; OS permission dialogs/delivery still need a device.
import { test, expect } from './support/test.js';
import { openSettings } from './support/nav.js';

test.use({ signedIn: true });

async function installAndroidBridge(page, requestedPermission) {
  await page.addInitScript(({ requestedPermission }) => {
    let permission = 'prompt';
    window.__nativeCalls = [];
    window.androidBridge = {};
    const methods = names => names.map(name => ({ name, rtype: 'promise' }));
    window.Capacitor = {
      PluginHeaders: [
        { name: 'Preferences', methods: methods(['get', 'set', 'remove']) },
        { name: 'LocalNotifications', methods: methods(['checkPermissions', 'requestPermissions', 'createChannel', 'schedule', 'cancel']) },
        { name: 'App', methods: [{ name: 'addListener', rtype: 'callback' }, ...methods(['removeListener'])] },
      ],
      nativeCallback: () => 'test-listener',
      nativePromise: async (plugin, method, options = {}) => {
        window.__nativeCalls.push({ plugin, method, options });
        if (plugin === 'Preferences') {
          // Share the existing fixture's seeded token/language storage.
          const key = `CapacitorStorage.${options.key}`;
          if (method === 'get') return { value: localStorage.getItem(key) };
          if (method === 'set') localStorage.setItem(key, options.value);
          if (method === 'remove') localStorage.removeItem(key);
          return {};
        }
        if (plugin === 'LocalNotifications') {
          if (method === 'requestPermissions') permission = requestedPermission;
          if (method === 'checkPermissions' || method === 'requestPermissions') return { display: permission };
        }
        return {};
      },
    };
  }, { requestedPermission });
}

test('Android can enable and save reminders from Settings', async ({ page, t }) => {
  await installAndroidBridge(page, 'granted');
  await openSettings(page, t);
  await page.getByText(t('settings:enableAction')).click();
  await expect(page.getByText(t('settings:morning'), { exact: true })).toBeVisible();
  await page.getByRole('switch').first().click();
  await page.getByText(t('settings:saveReminders')).click();
  await expect(page.getByText(t('settings:saved'))).toBeVisible();
  const calls = await page.evaluate(() => window.__nativeCalls);
  expect(calls.filter(c => c.method === 'requestPermissions')).toHaveLength(1);
  const scheduled = calls.find(c => c.method === 'schedule').options.notifications;
  expect(scheduled).toHaveLength(7);
  expect(scheduled.every(n => n.schedule.on.hour === 8 && n.schedule.on.minute === 0)).toBe(true);
  expect(scheduled.map(n => n.schedule.on.weekday).sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
});

test('Android permission denial keeps reminders disabled without scheduling', async ({ page, t }) => {
  await installAndroidBridge(page, 'denied');
  await openSettings(page, t);
  await page.getByText(t('settings:enableAction')).click();
  await expect.poll(async () => page.evaluate(() => window.__nativeCalls.filter(c => c.method === 'requestPermissions').length)).toBe(1);
  await expect(page.getByText(t('settings:enableText'))).toBeVisible();
  await expect(page.getByText(t('settings:saveReminders'))).toHaveCount(0);
  expect(await page.evaluate(() => window.__nativeCalls.some(c => c.method === 'schedule'))).toBe(false);
});
