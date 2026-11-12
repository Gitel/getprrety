import { Capacitor } from '@capacitor/core';
import { FirebaseMessaging } from '@capacitor-firebase/messaging';
import { Preferences } from '@capacitor/preferences';
import { api } from './api';
import i18n from './i18n';

const SESSION_KEY = 'gp_push_session';
const INSTALLATION_KEY = 'gp_push_installation';

export function secureUUID(crypto = globalThis.crypto) {
  if (crypto.randomUUID) return crypto.randomUUID();
  // iOS 15.0-15.3 has secure random bytes but not randomUUID yet. Keep the native
  // deployment target supported without falling back to predictable Math.random.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// Factory makes permission/lifecycle races testable without a real phone, server,
// token or Firebase account. The production instance is exported below.
export function createPushClient({ platform = Capacitor, plugin = FirebaseMessaging,
  storage = Preferences, client = api, uuid = () => secureUUID(),
  language = () => i18n.language === 'en' ? 'en' : 'he',
  timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone } = {}) {
  let active = null;
  let desiredUser = null;
  let generation = 0;
  let inFlight = null;
  let listenerPromise = null;
  let signedOut = false;
  const subscribers = new Set();
  const pendingActions = [];
  const native = () => platform.isNativePlatform();
  const read = async key => (await storage.get({ key })).value;

  async function permission(request = false) {
    if (!native()) return false;
    const current = await plugin.checkPermissions();
    if (current.receive === 'granted') return true;
    return request && (await plugin.requestPermissions()).receive === 'granted';
  }
  function emit(kind, data) {
    if (kind === 'action' && !subscribers.size) pendingActions.push(data);
    subscribers.forEach(callback => callback(kind, data));
  }
  function listen(callback) {
    subscribers.add(callback);
    pendingActions.splice(0).forEach(data => callback('action', data));
    if (native() && !listenerPromise) {
      // Install action listeners during Splash, before auth/network work; native
      // plugins retain a cold-start action until its JS listener is attached.
      listenerPromise = Promise.all([
        plugin.addListener('notificationActionPerformed', event => emit('action', event.notification?.data)),
        plugin.addListener('notificationReceived', event => emit('received', event.notification?.data)),
        plugin.addListener('tokenReceived', () => { if (desiredUser) connect(desiredUser).catch(() => {}); }),
      ]).catch(() => { listenerPromise = null; });
    }
    return () => subscribers.delete(callback);
  }
  async function connect(userId) {
    if (!native() || !userId) return false;
    signedOut = false;
    const owner = String(userId);
    if (desiredUser !== owner) { desiredUser = owner; generation += 1; }
    const revision = generation;
    if (inFlight) {
      await inFlight.catch(() => {});
      if (generation !== revision) return false;
    }
    const operation = (async () => {
      if (!await permission()) {
        // Permission can be revoked outside the app. Retire an earlier server
        // registration too, so delivery history does not claim a connected phone.
        let previous = active;
        if (!previous) {
          try { previous = JSON.parse(await read(SESSION_KEY) || 'null'); } catch { /* no valid saved session */ }
        }
        if (previous?.userId === owner) {
          await client.delete(`/api/notifications/devices/${previous.installationId}/${previous.sessionId}`).catch(() => {});
          await plugin.deleteToken().catch(() => {});
        }
        active = null;
        return false;
      }
      let installationId = await read(INSTALLATION_KEY);
      if (!installationId) {
        installationId = uuid();
        await storage.set({ key: INSTALLATION_KEY, value: installationId });
      }
      let session;
      try { session = JSON.parse(await read(SESSION_KEY) || 'null'); } catch { session = null; }
      if (!session || session.userId !== owner) {
        // A different account on a shared phone must get a fresh provider token
        // and session. Old notification taps will fail the session check below.
        await plugin.deleteToken();
        await plugin.removeAllDeliveredNotifications();
        session = { userId: owner, installationId, sessionId: uuid() };
        await storage.set({ key: SESSION_KEY, value: JSON.stringify(session) });
      }
      if (generation !== revision) return false;
      active = session;
      const { token } = await plugin.getToken();
      if (generation !== revision) return false;
      if (platform.getPlatform() === 'android') await plugin.createChannel({ id: 'getpretty',
        name: i18n.t('notifications:channelName'), description: i18n.t('notifications:channelDescription'),
        importance: 3, visibility: 0, sound: 'default' });
      await client.post('/api/notifications/devices', { ...session, token, platform: platform.getPlatform(),
        timeZone: timeZone(), language: language() });
      return generation === revision;
    })();
    inFlight = operation;
    try { return await operation; }
    finally { if (inFlight === operation) inFlight = null; }
  }
  async function disconnect() {
    if (!native()) return;
    signedOut = true;
    desiredUser = null;
    generation += 1;
    const prior = active;
    active = null;
    pendingActions.length = 0;
    // Finish an earlier registration before deactivation so a late register does
    // not revive the old account. The JWT is removed by AppContext only afterward.
    if (inFlight) await inFlight.catch(() => {});
    let session = prior;
    if (!session) {
      try { session = JSON.parse(await read(SESSION_KEY) || 'null'); } catch { /* malformed old preference */ }
    }
    if (session) await client.delete(`/api/notifications/devices/${session.installationId}/${session.sessionId}`).catch(() => {});
    await storage.remove({ key: SESSION_KEY });
    // Provider invalidation/clearing still happen during an offline logout.
    await Promise.allSettled([plugin.deleteToken(), plugin.removeAllDeliveredNotifications()]);
  }
  async function owns(data, userId) {
    if (signedOut || !data || !userId || String(data.userId) !== String(userId)) return false;
    let session = active;
    if (!session) {
      try { session = JSON.parse(await read(SESSION_KEY) || 'null'); } catch { return false; }
    }
    return session?.userId === String(userId) && session.sessionId === data.sessionId;
  }
  async function refresh() {
    if (!native() || signedOut) return false;
    let userId = active?.userId || desiredUser;
    if (!userId) {
      const { user } = await client.get('/api/auth/me');
      userId = user?.id || user?._id;
    }
    return userId ? connect(userId) : false;
  }
  return { permission, listen, connect, disconnect, owns, refresh };
}

export const push = createPushClient();
