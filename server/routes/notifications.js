const express = require('express');
const requireAuth = require('../middleware/auth');
const settings = require('../services/notifications/settings');

// Same auth middleware as the rest of the application. Existing activity logging
// stays intact; no route logs a registration token or notification/message body.
function createRouter(service = settings, auth = requireAuth) {
  const router = express.Router();
  router.use(auth);
  function handle(action) {
    return async (req, res) => {
      try {
        const result = await action(req);
        if (!result || result.error === 'user_not_found') return res.status(404).json({ code: 'user_not_found' });
        if (result.error) return res.status(result.error === 'rate_limited' ? 429
          : result.error === 'notifications_unavailable' ? 503 : 400).json({ code: result.error });
        res.set('Cache-Control', 'no-store');
        res.json(result);
      } catch { res.status(500).json({ code: 'notifications_failed' }); }
    };
  }
  router.get('/prefs', handle(req => service.getPreferences(req.user.id)));
  router.patch('/prefs', handle(req => service.savePreferences(req.user.id, req.body)));
  router.post('/migrate', handle(req => service.savePreferences(req.user.id, { routine: req.body?.routine }, { migrate: true })));
  router.post('/devices', handle(req => service.registerDevice(req.user.id, req.body)));
  router.delete('/devices/:installationId/:sessionId', handle(req => service.unregisterDevice(req.user.id,
    req.params.installationId, req.params.sessionId)));
  router.post('/snooze', handle(req => service.snooze(req.user.id, req.body?.notificationId)));
  return router;
}
module.exports = createRouter();
module.exports.createRouter = createRouter;
