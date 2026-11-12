const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  token: { type: String, required: true, unique: true, select: false },
  installationId: { type: String, required: true, index: true },
  // Rotates on login: an old notification tap cannot open another session/account.
  sessionId: { type: String, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  platform: { type: String, enum: ['android', 'ios'], required: true },
  timeZone: { type: String, required: true },
  language: { type: String, enum: ['en', 'he'], required: true },
  active: { type: Boolean, default: true },
  lastSeenAt: { type: Date, required: true },
}, { timestamps: true });
schema.index({ userId: 1, active: 1 });
module.exports = mongoose.model('DeviceToken', schema);
