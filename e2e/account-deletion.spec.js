// Account deletion UI against the mocked backend. Never delete a real account.
import { test, expect } from './support/test.js';
import { openSettings } from './support/nav.js';
import { makeT } from './support/i18n.js';

const PATH = '/api/auth/delete-account';
const confirmButton = (page, t) => page.getByRole('button', { name: t('settings:deletion.confirm'), exact: true });
const storage = page => page.evaluate(() => ({
  token: localStorage.getItem('CapacitorStorage.gp_token'),
  settings: localStorage.getItem('CapacitorStorage.ritualReminderSettings'),
  ids: localStorage.getItem('CapacitorStorage.ritualReminderNotificationIds'),
}));
async function confirm(page, t, email) {
  await page.getByRole('textbox', { name: t('settings:deletion.emailLabel') }).fill(email);
  await page.getByRole('checkbox').click();
}

for (const lang of ['en', 'he']) {
  test.describe(`signed-in deletion (${lang})`, () => {
    test.use({ signedIn: true, lang });

    test('Settings opens confirmation; both confirmations are required and Cancel deletes nothing', async ({ page, mock, t }) => {
      await openSettings(page, t);
      await page.getByRole('button', { name: t('settings:deletion.open'), exact: true }).click();
      await expect(page.getByRole('heading', { name: t('settings:deletion.title') })).toBeVisible();
      await expect(confirmButton(page, t)).toBeDisabled();
      const input = page.getByRole('textbox', { name: t('settings:deletion.emailLabel') });
      await input.fill(mock.state.user.email);
      await expect(confirmButton(page, t)).toBeDisabled();
      await page.getByRole('checkbox').click();
      await expect(confirmButton(page, t)).toBeEnabled();
      await input.fill('someone-else@example.test');
      await expect(confirmButton(page, t)).toBeDisabled();
      await page.getByRole('button', { name: t('common:cancel'), exact: true }).click();
      await expect(page.getByText(t('settings:title'), { exact: true })).toBeVisible();
      expect(mock.callsTo('POST', PATH)).toHaveLength(0);
    });

    test('confirmed deletion clears session and reminder settings, with no post-delete logout log', async ({ page, mock, t }) => {
      await page.goto('/account-deletion');
      await expect(page.getByRole('checkbox')).toBeVisible();
      await page.evaluate(() => {
        localStorage.setItem('CapacitorStorage.ritualReminderSettings', '{"amOn":true}');
        localStorage.setItem('CapacitorStorage.ritualReminderNotificationIds', '[1001]');
      });
      const typed = ` ${mock.state.user.email.toUpperCase()} `;
      await confirm(page, t, typed);
      mock.delay('POST', PATH, 250);
      // Two clicks in one event turn verify the synchronous duplicate-submit guard.
      await confirmButton(page, t).evaluate(el => { el.click(); el.click(); });
      await expect(page.getByRole('heading', { name: t('settings:deletion.successTitle') })).toBeVisible();
      expect(mock.callsTo('POST', PATH)).toHaveLength(1);
      // HTML email inputs trim surrounding whitespace before their change event.
      expect(mock.lastCall('POST', PATH)).toMatchObject({ authed: true, body: { confirmEmail: typed.trim(), acknowledged: true } });
      expect(await storage(page)).toEqual({ token: null, settings: null, ids: null });
      expect(mock.callsTo('POST', '/api/activity').filter(c => c.body.event === 'logout')).toHaveLength(0);
      await expect(page.locator('html')).toHaveAttribute('dir', lang === 'he' ? 'rtl' : 'ltr');
    });

    test('server failure leaves confirmation and session available for a successful retry', async ({ page, mock, t }) => {
      mock.override('POST', PATH, 500, { code: 'account_delete_failed' });
      await page.goto('/account-deletion');
      await expect(page.getByRole('checkbox')).toBeVisible();
      await confirm(page, t, mock.state.user.email);
      await confirmButton(page, t).click();
      await expect(page.getByRole('alert')).toHaveText(t('settings:deletion.failed'));
      expect((await storage(page)).token).not.toBeNull();
      await expect(confirmButton(page, t)).toBeEnabled();
      mock.clearOverride('POST', PATH);
      await confirmButton(page, t).click();
      await expect(page.getByRole('heading', { name: t('settings:deletion.successTitle') })).toBeVisible();
      expect(mock.callsTo('POST', PATH)).toHaveLength(2);
    });

    test('expired session requires sign-in and a fresh acknowledgment before retry', async ({ page, mock, t }) => {
      mock.override('POST', PATH, 401, { code: 'auth_invalid' });
      await page.goto('/account-deletion');
      await expect(page.getByRole('checkbox')).toBeVisible();
      await confirm(page, t, mock.state.user.email);
      await confirmButton(page, t).click();
      await expect(page.getByRole('button', { name: t('settings:deletion.signInButton') })).toBeVisible();
      expect((await storage(page)).token).toBeNull();
      await page.getByRole('textbox', { name: t('auth:login.emailPlaceholder') }).fill(mock.state.user.email);
      await page.getByLabel(t('auth:login.passwordPlaceholder'), { exact: true }).fill('synthetic-password');
      await page.getByRole('button', { name: t('settings:deletion.signInButton') }).click();
      await expect(page.getByRole('checkbox')).not.toBeChecked();
      await expect(page.getByRole('textbox', { name: t('settings:deletion.emailLabel') })).toHaveValue('');
      await expect(confirmButton(page, t)).toBeDisabled();
    });

    test('local cleanup failure reports the deleted account without claiming sign-out succeeded', async ({ page, mock, t }) => {
      await page.goto('/account-deletion');
      await expect(page.getByRole('checkbox')).toBeVisible();
      await page.evaluate(() => {
        const remove = Storage.prototype.removeItem;
        Storage.prototype.removeItem = function (key) {
          if (key === 'CapacitorStorage.gp_token') throw new Error('synthetic storage failure');
          return remove.call(this, key);
        };
      });
      await confirm(page, t, mock.state.user.email);
      await confirmButton(page, t).click();
      await expect(page.getByRole('heading', { name: t('settings:deletion.successTitle') })).toBeVisible();
      await expect(page.getByRole('alert')).toHaveText(t('settings:deletion.cleanupFailed'));
      await expect(page.getByText(t('settings:deletion.signedOut'), { exact: true })).toHaveCount(0);
      expect(mock.callsTo('POST', PATH)).toHaveLength(1);
    });
  });
}

test.describe('public deletion page without an app/session', () => {
  test('public Hebrew choice survives sign-in and successful deletion', async ({ page, mock }) => {
    const t = makeT('he');
    await page.goto('/account-deletion');
    await page.getByRole('button', { name: '\u05e2\u05d1\u05e8\u05d9\u05ea' }).click();
    await page.getByRole('textbox', { name: t('auth:login.emailPlaceholder') }).fill(mock.state.user.email);
    await page.getByLabel(t('auth:login.passwordPlaceholder'), { exact: true }).fill('synthetic-password');
    await page.getByRole('button', { name: t('settings:deletion.signInButton') }).click();
    await expect(page.getByRole('checkbox')).toBeVisible();
    await confirm(page, t, mock.state.user.email);
    await confirmButton(page, t).click();
    await expect(page.getByRole('heading', { name: t('settings:deletion.successTitle') })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  });

  test('email sign-in stays on deletion, with no signup or quiz, until explicit confirmation', async ({ page, mock, t }) => {
    await page.goto('/account-deletion/');
    await expect(page.getByRole('heading', { name: t('settings:deletion.title') })).toBeVisible();
    await page.getByRole('textbox', { name: t('auth:login.emailPlaceholder') }).fill(mock.state.user.email);
    await page.getByLabel(t('auth:login.passwordPlaceholder'), { exact: true }).fill('synthetic-password');
    await page.getByRole('button', { name: t('settings:deletion.signInButton') }).click();
    await expect(page.getByRole('checkbox')).toBeVisible();
    expect(mock.callsTo('POST', '/api/auth/login')).toHaveLength(1);
    expect(mock.callsTo('POST', '/api/auth/signup')).toHaveLength(0);
    expect(mock.callsTo('POST', PATH)).toHaveLength(0);
    await confirm(page, t, mock.state.user.email);
    await confirmButton(page, t).click();
    await expect(page.getByRole('heading', { name: t('settings:deletion.successTitle') })).toBeVisible();
  });

  test('wrong credentials do not expose confirmation or submit deletion', async ({ page, mock, t }) => {
    mock.override('POST', '/api/auth/login', 401, { code: 'invalid_credentials' });
    await page.goto('/account-deletion');
    await page.getByRole('textbox', { name: t('auth:login.emailPlaceholder') }).fill('wrong@example.test');
    await page.getByLabel(t('auth:login.passwordPlaceholder'), { exact: true }).fill('synthetic-password');
    await page.getByRole('button', { name: t('settings:deletion.signInButton') }).click();
    await expect(page.getByRole('alert')).toHaveText(t('errors:invalid_credentials'));
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    expect(mock.callsTo('POST', PATH)).toHaveLength(0);
  });

  test('Google sign-in sends no signup consent and still requires deletion confirmation', async ({ page, mock, t }) => {
    // Stub only Google's button/token callback, never a real OAuth request.
    await page.addInitScript(() => {
      let callback;
      window.google = { accounts: { id: {
        initialize: options => { callback = options.callback; },
        renderButton: element => {
          const button = document.createElement('button');
          button.textContent = 'Fake Google sign-in';
          button.onclick = () => callback({ credential: 'synthetic-google-credential' });
          element.appendChild(button);
        },
      } } };
    });
    await page.goto('/account-deletion');
    await page.getByRole('button', { name: 'Fake Google sign-in' }).click();
    await expect(page.getByRole('checkbox')).toBeVisible();
    expect(mock.lastCall('POST', '/api/auth/google').body).toEqual({ idToken: 'synthetic-google-credential' });
    expect(mock.callsTo('POST', PATH)).toHaveLength(0);
  });
});
