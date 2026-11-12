const express = require('express');
const { requireAdmin, requireCsrf } = require('../services/adminAuth');
const { logAdminAction } = require('../services/adminAudit');
const service = require('../services/notifications/admin');

function createRouter({ operations = service, auth = requireAdmin, csrf = requireCsrf, audit = logAdminAction } = {}) {
  const router = express.Router();
  router.use(auth);
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  router.get('/', async (req, res, next) => {
    try {
      res.render('admin/notifications', { admin: req.admin, ...await operations.pageData(req.query),
        saved: req.query.saved === '1', testQueued: req.query.test === '1' });
    } catch { next(new Error('Notification status could not be loaded.')); }
  });
  router.post('/settings', csrf, async (req, res, next) => {
    try {
      const fields = await operations.saveConfig(req.body);
      await audit(req, 'notification_config_updated', { fields });
      res.redirect('/admin/notifications?saved=1');
    } catch { next(new Error('Notification settings could not be saved.')); }
  });
  router.post('/test/:userId', csrf, async (req, res, next) => {
    try {
      if (!await operations.queueTest(req.params.userId, req.admin.email)) {
        return res.status(400).send('Test not queued. Check notification setup, switches, user and rate limit.');
      }
      await audit(req, 'notification_test_queued', { userId: req.params.userId });
      res.redirect(`/admin/notifications?userId=${req.params.userId}&test=1`);
    } catch { next(new Error('Test notification could not be queued.')); }
  });
  return router;
}
module.exports = createRouter();
module.exports.createRouter = createRouter;
