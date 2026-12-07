require('dotenv').config();
const path     = require('path');
const dns      = require('dns');
const express  = require('express');
const mongoose = require('mongoose');
const cors     = require('cors');
const helmet   = require('helmet');
const cookieParser = require('cookie-parser');

// Node's c-ares DNS resolver can't query link-local IPv6 DNS servers
// (fe80::... — common on Wi-Fi hotspots), causing mongodb+srv:// SRV
// lookups to fail with ECONNREFUSED even though the OS resolver works.
// Point Node at public resolvers so the SRV lookup always succeeds.
dns.setServers(['8.8.8.8', '1.1.1.1']);

const authRoutes     = require('./routes/auth');
const profileRoutes  = require('./routes/profile');
const catalogueRoutes = require('./routes/catalogue');
const analysisRoutes = require('./routes/analysis');
const checkinRoutes  = require('./routes/checkins');
const productRoutes  = require('./routes/products');
const uploadRoutes   = require('./routes/uploads');
const activityRoutes = require('./routes/activity');
const skinScanRoutes = require('./routes/skinScan');
const aiRoutes       = require('./routes/ai');
const cityRoutes     = require('./routes/cities');
const messageRoutes  = require('./routes/messages');
const bookingRoutes  = require('./routes/bookings');
const paymentRoutes  = require('./routes/payments');
const { syncCalendarEvents } = require('./services/bookingPayments');
const { matchAppointments } = require('./services/shopifyConsultations');
const routineProgressRoutes = require('./routes/routineProgress');
const adminRoutes    = require('./routes/admin');
const skinScanPoller = require('./jobs/skinScanPoller');
const { mailConfigError } = require('./services/clinicNotify');
const { startAnalysisDeadline } = require('./services/anthropic/analysisDeadline');
const notificationRoutes = require('./routes/notifications');
const { sweep: sweepNotifications } = require('./services/notifications/dispatcher');
const { configuration: pushConfiguration } = require('./services/notifications/sender');

const app = express();
app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(helmet());
app.use(cookieParser());
const configuredOrigins = (process.env.CORS_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean);
const developmentOrigins = ['http://localhost:19006', 'http://localhost:8081', 'http://localhost:5173'];
// Allow the bundled iOS app's exact WebView origin even on older server configurations.
const allowedOrigins = ['capacitor://localhost', ...configuredOrigins];
if (process.env.NODE_ENV !== 'production') allowedOrigins.push(...developmentOrigins);
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    const err = new Error('Origin not allowed');
    err.status = 403;
    return callback(err);
  },
}));

// Skin scan uploads contain up to three base64 images and have their own strict per-image checks.
// Keep the general API limit small so photos can never leak into analysis/profile documents again.
app.use('/api/skin-scan', express.json({ limit: '35mb' }), skinScanRoutes);
// Shopify webhooks need the RAW body to verify their HMAC signature, so this mount must stay
// BEFORE the global express.json() below (which would consume and re-parse the body).
app.use('/api/payments', express.raw({ type: 'application/json', limit: '1mb' }), paymentRoutes);
// Skin photos are sent as labelled base64 data for Anthropic; parse this one route before the 1 MB API limit.
// Start its 85s server deadline at ingress; browser upload time has already begun, so the client keeps a 90s ceiling.
app.use('/api/ai/analyze-skin', startAnalysisDeadline, express.json({ limit: '35mb' }));
app.use(express.json({ limit: '1mb' }));

// Health check
app.get('/health', (_, res) => res.json({ status: 'ok' }));

// Routes
app.use('/api/auth',      authRoutes);
app.use('/api/profile',   profileRoutes);
app.use('/api/analysis',  analysisRoutes);
app.use('/api/catalogue', catalogueRoutes); // catalogue product data (auth) + product photos (public)
app.use('/api/checkins',  checkinRoutes);
app.use('/api/products',  productRoutes);
app.use('/api/uploads',   uploadRoutes);
app.use('/api/activity',  activityRoutes);
app.use('/api/ai',        aiRoutes);
app.use('/api/cities',    cityRoutes);
app.use('/api/messages',  messageRoutes); // in-app messages with the clinic
app.use('/api/bookings',  bookingRoutes); // in-app consultation booking
app.use('/api/routine-progress', routineProgressRoutes); // Home step ticks, per user per day
app.use('/api/notifications', notificationRoutes);

// Server-rendered clinic admin dashboard (Google sign-in + email allow-list)
app.use('/admin',         adminRoutes);

// Global error handler
app.use((err, req, res, next) => {
  if (res.writableEnded || res.destroyed) return;
  console.error(err.stack);
  const status = err.status
    || (err.type === 'entity.too.large' || err.code === 'LIMIT_FILE_SIZE' ? 413 : null)
    || (typeof err.code === 'string' && err.code.startsWith('LIMIT_') ? 400 : 500);
  res.status(status).json({ error: status === 413 ? 'Request payload is too large' : status === 403 ? 'Origin not allowed' : 'Internal server error' });
});

const PORT = process.env.PORT || 3001;
console.log(pushConfiguration().description); // Names/status only, never credentials.

// Say at boot whether clinic notification email is switched on. POSTMARK_* live only in
// the droplet's server/.env, which no deploy step writes or verifies, so the feature can
// ship and sit silently disabled — which is exactly what happened. Logged on every
// restart so `pm2 logs server` answers the question without waiting for a quiz
// completion. Deliberately NOT a process exit: the clinic email is a notification, and
// killing signup/quiz/analysis over it would turn a notification outage into a full one.
const mailProblem = mailConfigError();
console[mailProblem ? 'error' : 'log'](
  mailProblem
    ? `⚠️  Clinic notification email DISABLED — ${mailProblem}. New-client emails will not be sent.`
    : '✉️  Clinic notification email configured'
);

// In-app booking: say at boot whether it is on and, if not, which settings are missing (names only,
// never values), so a silent "menu item missing" can be explained from `pm2 logs`.
console.log(`📅 ${require('./services/bookings').bookingBootLine()}`);

mongoose
  .connect(process.env.MONGODB_URI)
  .then(() => {
    console.log('✅ MongoDB connected');
  if (process.env.DISABLE_BACKGROUND_JOBS !== '1') {
    skinScanPoller.recoverPendingScans().catch(err => console.error('Skin scan recovery error:', err));
    setInterval(() => {
      skinScanPoller.recoverPendingScans().catch(err => console.error('Skin scan recovery error:', err));
    }, 30000).unref();
    // Every 60 s: release unpaid holds that ran out, then write any missing calendar events of
    // paid bookings. Both run even when the clinic switched booking off (paid rows still need their
    // event). The two steps are separate so one failing never blocks the other; errors are logged only.
    setInterval(async () => {
      try {
        await require('./services/bookings').expireHolds();
      } catch (err) {
        console.error(`Booking sweep error: expireHolds (${err && err.name})`);
      }
      try {
        if (require('./services/calendar').isConfigured()) await syncCalendarEvents();
      } catch (err) {
        console.error(`Booking sweep error: calendar sync (${err && err.name})`);
      }
    }, 60000).unref();
    // Separate from booking/calendar work: a provider outage cannot block either.
    setInterval(() => {
      sweepNotifications().catch(() => console.error('Notification sweep failed'));
    }, 60000).unref();
    // Every 5 minutes: find the appointment time of consultations bought directly in Shopify
    // (the customer picks it on the clinic's Google appointment page). Read-only on the calendar.
    setInterval(async () => {
      try {
        if (require('./services/calendar').isConfigured()) await matchAppointments();
      } catch (err) {
        console.error(`Shopify consultation sweep error (${err && err.name})`);
      }
    }, 5 * 60 * 1000).unref();

  }
    app.listen(PORT, () => console.log(`🚀 Server running on port ${PORT}`));
  })
  .catch(err => {
    console.error('MongoDB connection error:', err);
    process.exit(1);
  });
