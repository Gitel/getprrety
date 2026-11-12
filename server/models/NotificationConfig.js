const mongoose = require('mongoose');
const { TYPES } = require('../services/notifications/policy');
const schema = new mongoose.Schema({
  key: { type: String, default: 'main', unique: true },
  // Opt-in activation after Firebase + installed devices have been verified.
  enabled: { type: Boolean, default: false },
  types: { type: new mongoose.Schema(Object.fromEntries(Object.keys(TYPES).map(key =>
    [key, { type: Boolean, default: true }])), { _id: false }), default: () => ({}) },
}, { timestamps: true });
module.exports = mongoose.model('NotificationConfig', schema);
