const { send, failure, configuration } = require('./sender');

test('configuration starts disabled and lists only missing variable names', () => {
  expect(configuration({}).enabled).toBe(false);
  expect(configuration({ PUSH_ENABLED: 'true' }).missing).toEqual(['FCM_PROJECT_ID', 'FCM_SERVICE_ACCOUNT_JSON_B64']);
  expect(configuration({ PUSH_ENABLED: 'true', PUSH_SENDER: 'mock' }).enabled).toBe(true);
  expect(configuration({ PUSH_ENABLED: 'true', PUSH_SENDER: 'typo' }).enabled).toBe(false);
});

test('only UNREGISTERED is treated as a dead token, not a generic invalid payload', () => {
  expect(failure(400, { error: { status: 'INVALID_ARGUMENT' } }).dead).toBe(false);
  expect(failure(404, { error: { details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNREGISTERED' }] } }).dead).toBe(true);
  expect(failure(429, {}).retry).toBe(true);
  expect(failure(503, {}).retry).toBe(true);
  expect(failure(403, {}).retry).toBe(false);
});

test('FCM request contains token/auth, string data and native presentation fields without exposing provider output', async () => {
  const fetchImpl = jest.fn(async () => ({ ok: true }));
  const result = await send({ token: 'PRIVATE_TOKEN' }, { title: 'Title', body: 'Body', data: { type: 'test' },
    expiresAt: new Date(Date.now() + 60000) }, { env: { FCM_PROJECT_ID: 'project-test' }, fetchImpl,
    authClient: { getAccessToken: async () => 'PRIVATE_ACCESS' } });
  expect(result).toEqual({ ok: true, code: 'ACCEPTED' });
  const [url, request] = fetchImpl.mock.calls[0];
  expect(url).toBe('https://fcm.googleapis.com/v1/projects/project-test/messages:send');
  expect(request.headers.Authorization).toBe('Bearer PRIVATE_ACCESS');
  const payload = JSON.parse(request.body).message;
  expect(payload.token).toBe('PRIVATE_TOKEN');
  expect(payload.android.notification.channel_id).toBe('getpretty');
  expect(payload.android.priority).toBe('high');
  expect(payload.apns.payload.aps.sound).toBe('default');
  expect(JSON.stringify(result)).not.toMatch(/PRIVATE/);
});

test('provider/credential exceptions are sanitized and retryable', async () => {
  const result = await send({}, {}, { authClient: { getAccessToken: async () => { throw new Error('PRIVATE_KEY'); } } });
  expect(result).toEqual({ ok: false, retry: true, code: 'TRANSPORT_OR_AUTH' });
});
