// Browser-only native-bridge fake. The application code still uses the real
// Capacitor JS proxies. No Firebase calls, phone notifications or DB are involved.
export function nativeNotificationsInit({ permission = 'granted' } = {}) {
  // Match the real Android bridge detection. A custom platform would also load
  // the plugin's web implementation, which intentionally needs Firebase Web setup.
  window.androidBridge = {};
  window.__notificationPermission = permission;
  window.__nativeNotificationCalls = [];
  const listeners = {};
  const headers = {
    Preferences: ['get', 'set', 'remove'],
    FirebaseMessaging: ['checkPermissions', 'requestPermissions', 'getToken', 'deleteToken',
      'removeAllDeliveredNotifications', 'createChannel'],
    LocalNotifications: ['cancel'],
    App: [],
  };
  window.__emitNativeNotification = (kind, data) => {
    const event = kind === 'action' ? 'notificationActionPerformed' : 'notificationReceived';
    (listeners[`FirebaseMessaging:${event}`] || []).forEach(fn => fn({ notification: { data } }));
  };
  window.Capacitor = {
    PluginHeaders: Object.entries(headers).map(([name, methods]) => ({ name,
      methods: [...methods.map(method => ({ name: method, rtype: 'promise' })),
        { name: 'addListener', rtype: 'callback' }, { name: 'removeListener', rtype: 'promise' }] })),
    nativeCallback(plugin, method, options, callback) {
      window.__nativeNotificationCalls.push({ plugin, method, eventName: options?.eventName });
      if (method === 'addListener') {
        const key = `${plugin}:${options.eventName}`;
        (listeners[key] ||= []).push(callback);
      }
      return 'fake-callback-id';
    },
    async nativePromise(plugin, method, options = {}) {
      window.__nativeNotificationCalls.push({ plugin, method });
      if (plugin === 'Preferences') {
        const key = `CapacitorStorage.${options.key}`;
        if (method === 'get') return { value: localStorage.getItem(key) };
        if (method === 'set') localStorage.setItem(key, options.value);
        if (method === 'remove') localStorage.removeItem(key);
      }
      if (plugin === 'FirebaseMessaging') {
        if (method === 'checkPermissions') return { receive: window.__notificationPermission };
        if (method === 'requestPermissions') {
          window.__notificationPermission = window.__denyNotificationRequest ? 'denied' : 'granted';
          return { receive: window.__notificationPermission };
        }
        if (method === 'getToken') return { token: 'native-e2e-fake-token-only' };
      }
      return {};
    },
  };
}
