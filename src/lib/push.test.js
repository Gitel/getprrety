import { createPushClient, secureUUID } from './push';
import { notificationTarget } from './pushRoutes';
jest.mock('@capacitor-firebase/messaging', () => ({ FirebaseMessaging: {} }));
test('older iPhones use secure UUID v4 bytes when randomUUID is unavailable', () => {
  const crypto = { getRandomValues: jest.fn(bytes => { bytes.fill(1); return bytes; }) };
  expect(secureUUID(crypto)).toMatch(/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/);
  expect(crypto.getRandomValues).toHaveBeenCalledTimes(1);
});

function fixture() {
  const prefs = {};
  const callbacks = {};
  const plugin = {
    checkPermissions: jest.fn(async () => ({ receive: 'granted' })),
    requestPermissions: jest.fn(async () => ({ receive: 'granted' })),
    getToken: jest.fn(async () => ({ token: 'fake-phone-token' })), deleteToken: jest.fn(async () => {}),
    removeAllDeliveredNotifications: jest.fn(async () => {}), createChannel: jest.fn(async () => {}),
    addListener: jest.fn(async (name, fn) => { callbacks[name] = fn; return { remove() {} }; }),
  };
  let counter = 0;
  const deps = { plugin, platform: { isNativePlatform: () => true, getPlatform: () => 'android' },
    storage: { get: async ({ key }) => ({ value: prefs[key] || null }), set: async ({ key, value }) => { prefs[key] = value; },
      remove: async ({ key }) => { delete prefs[key]; } },
    client: { post: jest.fn(async () => ({})), delete: jest.fn(async () => ({})), get: jest.fn(async () => ({ user: { _id: 'user1' } })) },
    uuid: () => `session-${++counter}`, language: () => 'he', timeZone: () => 'Asia/Jerusalem' };
  return { prefs, callbacks, plugin, deps, push: createPushClient(deps) };
}

test('native registration includes account session/zone/language and reuses the session on resume', async () => {
  const f = fixture();
  await f.push.connect('user1');
  const first = f.deps.client.post.mock.calls[0][1];
  expect(first).toEqual(expect.objectContaining({ userId: 'user1', platform: 'android', language: 'he', timeZone: 'Asia/Jerusalem' }));
  await f.push.connect('user1');
  expect(f.deps.client.post.mock.calls[1][1].sessionId).toBe(first.sessionId);
});
test('web and denied permission do not register devices', async () => {
  const f = fixture();
  f.deps.platform.isNativePlatform = () => false;
  expect(await f.push.connect('user1')).toBe(false);
  expect(f.plugin.getToken).not.toHaveBeenCalled();
  f.deps.platform.isNativePlatform = () => true;
  f.plugin.checkPermissions.mockResolvedValue({ receive: 'denied' });
  expect(await f.push.connect('user1')).toBe(false);
  expect(f.deps.client.post).not.toHaveBeenCalled();
});
test('changing accounts rotates the session/token and rejects a previous account tap', async () => {
  const f = fixture();
  await f.push.connect('user1');
  const a = f.deps.client.post.mock.calls[0][1];
  expect(await f.push.owns({ userId: 'user1', sessionId: a.sessionId }, 'user1')).toBe(true);
  await f.push.connect('user2');
  const b = f.deps.client.post.mock.calls[1][1];
  expect(b.sessionId).not.toBe(a.sessionId);
  expect(await f.push.owns({ userId: 'user1', sessionId: a.sessionId }, 'user2')).toBe(false);
  expect(await f.push.owns({ userId: 'user2', sessionId: a.sessionId }, 'user2')).toBe(false);
});
test('logout invalidates provider token and removes notifications even if server is offline', async () => {
  const f = fixture();
  await f.push.connect('user1');
  f.deps.client.delete.mockRejectedValue(new Error('offline'));
  await f.push.disconnect();
  expect(f.plugin.deleteToken).toHaveBeenCalledTimes(2); // fresh session, then logout
  expect(f.plugin.removeAllDeliveredNotifications).toHaveBeenCalledTimes(2);
  expect(f.prefs.gp_push_session).toBeUndefined();
  expect(await f.push.owns({ userId: 'user1', sessionId: 'old' }, 'user1')).toBe(false);
});
test('logout during token acquisition cannot register after logout', async () => {
  const f = fixture();
  let release;
  f.plugin.getToken.mockImplementation(() => new Promise(resolve => { release = resolve; }));
  const connecting = f.push.connect('user1');
  while (!release) await Promise.resolve();
  const disconnecting = f.push.disconnect();
  release({ token: 'late-token' });
  await Promise.all([connecting, disconnecting]);
  expect(f.deps.client.post).not.toHaveBeenCalled();
});
test('logout rejects taps and metadata refresh immediately, before network cleanup finishes', async () => {
  const f = fixture();
  await f.push.connect('user1');
  const registration = f.deps.client.post.mock.calls[0][1];
  let finish;
  f.deps.client.delete.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const stopping = f.push.disconnect();
  while (!finish) await Promise.resolve();
  expect(await f.push.owns({ userId: 'user1', sessionId: registration.sessionId }, 'user1')).toBe(false);
  expect(await f.push.refresh()).toBe(false);
  expect(f.deps.client.get).not.toHaveBeenCalled();
  finish({});
  await stopping;
});
test('revoking phone permission deactivates a previous registration on resume', async () => {
  const f = fixture();
  await f.push.connect('user1');
  f.plugin.checkPermissions.mockResolvedValue({ receive: 'denied' });
  await f.push.connect('user1');
  expect(f.deps.client.delete).toHaveBeenCalledTimes(1);
  expect(f.deps.client.post).toHaveBeenCalledTimes(1);
});
test('action listeners are attached before boot and deliver fixed data without logging tokens', async () => {
  const f = fixture();
  const callback = jest.fn();
  const remove = f.push.listen(callback);
  await Promise.resolve();
  f.callbacks.notificationActionPerformed({ notification: { data: { type: 'routine_am' } } });
  expect(callback).toHaveBeenCalledWith('action', { type: 'routine_am' });
  remove();
});
test.each([null, {}, { type: 'constructor' }, { type: '__proto__' }, { type: 'Unknown', screen: 'Quiz' }])(
  'untrusted routes are ignored %#', data => expect(notificationTarget(data)).toBeNull());
test('routine/check-in taps select the correct destination and reassessment does not start a quiz', () => {
  expect(notificationTarget({ type: 'routine_pm', nid: 'a'.repeat(24) })).toEqual({ name: 'Home', params: { period: 'pm', notificationId: 'a'.repeat(24) } });
  expect(notificationTarget({ type: 'checkin_weekly' })).toEqual({ name: 'Home', params: { checkIn: true } });
  expect(notificationTarget({ type: 'retake_monthly', screen: 'Quiz' }).name).toBe('Settings');
});
