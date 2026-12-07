const mongoose = require('mongoose');
const router = require('express').Router();
const SkinAnalysis = require('../models/SkinAnalysis');
const SkinScan = require('../models/SkinScan');
const User = require('../models/User');
const requireAuth = require('../middleware/auth');
const { sanitizeQuizAnswers, sanitizeValue } = require('../services/sanitizeQuizAnswers');
const { notifyClinic } = require('../services/clinicNotify');
const { readingEvent } = require('../services/notifications/events');
const { saveAnalysis } = require('../services/saveAnalysis');
const { sanitizeSrProducts, sanitizeShelfAnalysis } = require('../services/analysisFields');
const { scanView } = require('../services/skinScan/scanView');

function locationFromQuizAnswers(answers) {
  const city = typeof answers?.city === 'string' ? answers.city.trim().slice(0, 160) : '';
  if (!city) return null;

  const country = typeof answers.country === 'string' && /^[A-Za-z]{2}$/.test(answers.country.trim())
    ? answers.country.trim().toUpperCase()
    : null;
  const lat = typeof answers.lat === 'number' && Number.isFinite(answers.lat) && answers.lat >= -90 && answers.lat <= 90
    ? answers.lat
    : null;
  const lng = typeof answers.lng === 'number' && Number.isFinite(answers.lng) && answers.lng >= -180 && answers.lng <= 180
    ? answers.lng
    : null;
  const timezone = typeof answers.timezone === 'string' && answers.timezone.trim()
    ? answers.timezone.trim().slice(0, 100)
    : null;

  return { city, country, lat, lng, timezone };
}

// Reads the client's allowlisted provider claim so provider provenance survives persistence.
// Anything unexpected is stored as null ("unknown") rather than rejected: this is
// diagnostic metadata, and it must never be the reason an assessment fails to save.
function analysisSourceFromBody(body) {
  const source = ['gemini', 'bedrock', 'anthropic', 'fallback'].includes(body?.source) ? body.source : null;
  // A reason only makes sense for a fallback; cap it so a long error cannot bloat the doc.
  const fallbackReason = source === 'fallback' && typeof body.fallbackReason === 'string' && body.fallbackReason.trim()
    ? body.fallbackReason.trim().slice(0, 200)
    : null;
  return { source, fallbackReason };
}

// The analysis extras the client relays from the provider response (see SkinAnalysis).
// The server cannot validate their full shape (the provider contract owns it), so each one is run through
// the same sanitizer as quiz answers: drops data: URLs, strings over 5000 chars and
// prototype keys, and caps array length, key count and nesting depth. Missing -> null.
const GEMINI_EXTRA_FIELDS = ['srProducts', 'shelfAnalysis', 'safetyFlags', 'checkInPrompts', 'eventPrep'];
function geminiExtrasFromBody(body) {
  const extras = {};
  for (const field of GEMINI_EXTRA_FIELDS) {
    const value = body?.[field];
    // Only objects/arrays are meaningful here; a bare string or number is dropped.
    extras[field] = value && typeof value === 'object' ? (sanitizeValue(value) ?? null) : null;
  }
  return extras;
}

async function withSkinScan(doc, userId) {
  if (!doc) return null;
  const analysis = doc.toObject ? doc.toObject() : { ...doc };
  // When the user's first reading happened: the Profile score section shows
  // "Day N" = calendar days from it to this analysis (src/lib/scoreReading.js).
  const first = await SkinAnalysis.findOne({ userId }).sort({ createdAt: 1 }).select('createdAt');
  analysis.firstReadingAt = first?.createdAt || analysis.createdAt || null;
  if (!analysis.skinScanId) return analysis;
  const scan = await SkinScan.findOne({ _id: analysis.skinScanId, userId, status: 'complete' })
    .select('merged fusion reading readingStatus');
  // Same shape as GET /api/skin-scan/:id, so a reloaded analysis renders the score section too.
  if (scan) analysis.skinScan = await scanView(scan);
  return analysis;
}

router.post('/', requireAuth, async (req, res) => {
  try {
    const {
      eraId, era, skinAnalysis, keyInsights, productAudit, routine, affirmation, quizAnswers, quizPhotoIds, skinScanId,
      srProducts, shelfAnalysis,
    } = req.body;
    if (!eraId) return res.status(400).json({ error: 'eraId is required' });

    // Idempotency key from the client's retry loop. Absent for older builds, which
    // keep the previous behavior.
    const clientRequestId = typeof req.body.clientRequestId === 'string' && req.body.clientRequestId.trim()
      ? req.body.clientRequestId.trim().slice(0, 100)
      : null;

    let ownedScanId = null;
    if (skinScanId) {
      if (!mongoose.isValidObjectId(skinScanId)) return res.status(400).json({ error: 'Invalid skinScanId' });
      const owned = await SkinScan.exists({ _id: skinScanId, userId: req.user.id });
      if (!owned) return res.status(403).json({ error: 'Skin scan is not owned by this user' });
      ownedScanId = skinScanId;
    }

    const cleanQuizAnswers = sanitizeQuizAnswers(quizAnswers);
    const referralSource = typeof cleanQuizAnswers.referralSource === 'string' && cleanQuizAnswers.referralSource.trim()
      ? cleanQuizAnswers.referralSource.trim().slice(0, 60)
      : null;
    const { doc, created } = await saveAnalysis({
      userId: req.user.id,
      skinScanId: ownedScanId,
      eraId,
      era,
      skinAnalysis,
      keyInsights,
      productAudit,
      routine,
      affirmation,
      quizAnswers: cleanQuizAnswers,
      quizPhotoIds: Array.isArray(quizPhotoIds) ? quizPhotoIds.slice(0, 20) : [],
      referralSource,
      clientRequestId,
      ...analysisSourceFromBody(req.body),
      // safetyFlags / checkInPrompts / eventPrep (generic sanitizer). It also returns
      // srProducts / shelfAnalysis, which the two lines below deliberately override.
      ...geminiExtrasFromBody(req.body),
      // Same sanitizers the admin editors use: only the fields the app renders, capped.
      // Older app builds do not send these; both become null (= "no section").
      // Must stay AFTER the spread above so these stricter versions win (owner decision).
      srProducts: sanitizeSrProducts(srProducts),
      shelfAnalysis: sanitizeShelfAnalysis(shelfAnalysis),
    });

    if (created) {
      const location = locationFromQuizAnswers(cleanQuizAnswers);
      if (location) await User.findByIdAndUpdate(req.user.id, location, { runValidators: true });
    }
    // 200 rather than 201 on a recognised retry: nothing new was created.
    res.status(created ? 201 : 200).json({ analysis: await withSkinScan(doc, req.user.id) });

    // Notify the clinic that a new client finished their skin reading. Fire-and-forget:
    // a mail failure must never break analysis save. Gated on `created` because
    // clinicNotifiedAt only guards re-sends for one document — a duplicate document
    // used to slip straight past it and email the clinic twice.
    // Assumption: fires for every quiz completion, since the clinic is currently the only
    // acquisition channel. When a second channel exists, gate on referralSource === 'lu_clinic'.
    if (created) {
      notifyClinic(doc).catch(err => console.error('Clinic notification failed:', err));
      // This is the persisted reading the app can actually open, not an earlier
      // raw photo-scan stage that may not have a signed-in owner yet.
      readingEvent(doc).catch(() => {});
    }
  } catch {
    res.status(500).json({ error: 'Unable to save analysis' });
  }
});

router.patch('/latest/photos', requireAuth, async (req, res) => {
  try {
    const quizPhotoIds = Array.isArray(req.body.quizPhotoIds) ? req.body.quizPhotoIds.slice(0, 20) : [];
    const doc = await SkinAnalysis.findOneAndUpdate(
      { userId: req.user.id },
      { $push: { quizPhotoIds: { $each: quizPhotoIds } } },
      { new: true, sort: { createdAt: -1 } }
    );
    if (!doc) return res.status(404).json({ error: 'No analysis found' });
    res.json({ analysis: await withSkinScan(doc, req.user.id) });
  } catch {
    res.status(500).json({ error: 'Unable to attach photos' });
  }
});

router.get('/latest', requireAuth, async (req, res) => {
  try {
    const doc = await SkinAnalysis.findOne({ userId: req.user.id }).sort({ createdAt: -1 });
    if (!doc) return res.status(404).json({ error: 'No analysis found' });
    res.json({ analysis: await withSkinScan(doc, req.user.id) });
  } catch {
    res.status(500).json({ error: 'Unable to load analysis' });
  }
});

router.get('/', requireAuth, async (req, res) => {
  try {
    const docs = await SkinAnalysis.find({ userId: req.user.id }).sort({ createdAt: -1 }).limit(10);
    res.json({ analyses: docs });
  } catch {
    res.status(500).json({ error: 'Unable to load analyses' });
  }
});

module.exports = router;
module.exports.locationFromQuizAnswers = locationFromQuizAnswers;
module.exports.analysisSourceFromBody = analysisSourceFromBody;
module.exports.geminiExtrasFromBody = geminiExtrasFromBody;
