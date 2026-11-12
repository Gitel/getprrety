const mongoose = require('mongoose');
const { TYPES } = require('../services/notifications/policy');

// Durable outbox + delivery history. Results contain only device ROW ids and
// sanitized provider codes; never registration tokens or message/analysis content.
const schema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  type: { type: String, enum: Object.keys(TYPES), required: true },
  dedupeKey: { type: String, required: true, unique: true },
  data: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
  sendAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  status: { type: String, enum: ['queued', 'sending', 'sent', 'skipped', 'failed'], default: 'queued' },
  reason: { type: String, default: null },
  attempts: { type: Number, default: 0 },
  claimedAt: { type: Date, default: null },
  claimId: { type: String, default: null },
  results: { type: [{ deviceId: String, sessionId: String, ok: Boolean, retry: Boolean, code: String }], default: [], _id: false },
  sentAt: { type: Date, default: null },
}, { timestamps: true });
schema.index({ status: 1, sendAt: 1 });
schema.index({ userId: 1, sentAt: -1 });
schema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * 86400 });
module.exports = mongoose.model('Notification', schema);
