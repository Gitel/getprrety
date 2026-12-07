const { GoogleAuth } = require('google-auth-library');

function configuration(env = process.env) {
  const enabled = ['1', 'true'].includes(env.PUSH_ENABLED);
  const mode = env.PUSH_SENDER || 'fcm';
  const missing = mode === 'mock' ? [] : ['FCM_PROJECT_ID', 'FCM_SERVICE_ACCOUNT_JSON_B64'].filter(k => !env[k]);
  const valid = ['mock', 'fcm'].includes(mode);
  return { enabled: enabled && valid && missing.length === 0, mode, missing,
    description: !enabled ? 'Push disabled (PUSH_ENABLED)' : !valid ? 'Push disabled (invalid PUSH_SENDER)'
      : missing.length ? `Push disabled (missing ${missing.join(', ')})` : `Push configured (${mode})` };
}

let auth;
function getAuth(env) {
  if (!auth) {
    const credentials = JSON.parse(Buffer.from(env.FCM_SERVICE_ACCOUNT_JSON_B64, 'base64').toString('utf8'));
    auth = new GoogleAuth({ credentials, scopes: ['https://www.googleapis.com/auth/firebase.messaging'] });
  }
  return auth;
}

// A dead registration token is different from an invalid payload/configuration.
// INVALID_ARGUMENT alone must NEVER deactivate a token (it can mean our bug).
function failure(status, body) {
  const detail = body?.error?.details?.find(d => d['@type'] === 'type.googleapis.com/google.firebase.fcm.v1.FcmError');
  const code = detail?.errorCode || `HTTP_${Number(status) || 0}`;
  return { ok: false, dead: code === 'UNREGISTERED', retry: status === 429 || status >= 500,
    code: /^[A-Z_0-9]{1,80}$/.test(code) ? code : 'PROVIDER_ERROR' };
}

async function send(device, notification, { env = process.env, fetchImpl = fetch, authClient } = {}) {
  if (env.PUSH_SENDER === 'mock') return { ok: true, code: 'MOCK' };
  try {
    const provider = authClient || getAuth(env);
    const token = await provider.getAccessToken();
    const accessToken = typeof token === 'string' ? token : token?.token;
    if (!accessToken) return { ok: false, retry: true, code: 'AUTH_UNAVAILABLE' };
    const result = await fetchImpl(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(env.FCM_PROJECT_ID)}/messages:send`, {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: { token: device.token,
        notification: { title: notification.title, body: notification.body }, data: notification.data,
        // These are permissioned, user-visible alerts, including time-sensitive
        // routines/appointments. High priority permits delivery while in Doze.
        android: { priority: 'high', ttl: `${Math.max(0, Math.floor((+new Date(notification.expiresAt) - Date.now()) / 1000))}s`,
          notification: { channel_id: 'getpretty', icon: 'ic_stat_notify' } },
        apns: { headers: { 'apns-expiration': String(Math.floor(+new Date(notification.expiresAt) / 1000)) },
          payload: { aps: { sound: 'default' } } },
      } }),
    });
    return result.ok ? { ok: true, code: 'ACCEPTED' } : failure(result.status, await result.json().catch(() => ({})));
  } catch {
    // Exceptions may carry an entire request, private key or registration token.
    // Return only a fixed code. No raw provider errors reach logs or admin pages.
    return { ok: false, retry: true, code: 'TRANSPORT_OR_AUTH' };
  }
}
module.exports = { send, configuration, failure };
