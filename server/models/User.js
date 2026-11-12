const mongoose = require('mongoose');
const { DEFAULTS } = require('../services/notifications/policy');

const routineSchema = new mongoose.Schema({
  amOn: { type: Boolean, default: false }, pmOn: { type: Boolean, default: false },
  amTime: { type: String, default: '08:00' }, pmTime: { type: String, default: '21:00' },
  amDays: { type: [Number], default: () => [...DEFAULTS.routine.amDays] },
  pmDays: { type: [Number], default: () => [...DEFAULTS.routine.pmDays] },
}, { _id: false });
const notificationPrefsSchema = new mongoose.Schema({
  messages: { type: Boolean, default: true }, appointments: { type: Boolean, default: true },
  results: { type: Boolean, default: true }, encouragement: { type: Boolean, default: true },
  checkins: { type: Boolean, default: true }, reassessment: { type: Boolean, default: true },
  routine: { type: routineSchema, default: () => ({}) },
  quietHours: { type: new mongoose.Schema({ enabled: { type: Boolean, default: true },
    start: { type: String, default: '22:00' }, end: { type: String, default: '07:00' } }, { _id: false }),
  default: () => ({}) },
}, { _id: false });

const userSchema = new mongoose.Schema({
  firstName:      { type: String, trim: true },
  email:          { type: String, required: true, unique: true, lowercase: true, trim: true },
  // Required unless the account signs in with Google or is an admin invite not yet redeemed
  // (invitedAt set): an invited user has no password until they follow the link.
  passwordHash:   { type: String, required: function () { return !this.googleId && !this.invitedAt; } },
  // Set when an admin created the account through an invite; null for self-signup.
  invitedAt:      { type: Date, default: null },
  // No default: an email signup must leave this field absent entirely. It previously
  // defaulted to null, and see the index below for why that broke every signup.
  googleId:       { type: String },
  skinEra:        { type: String, default: null },
  skincareTiming:  { type: String, enum: ['morning', 'night', 'both', null], default: null },
  // The user's chosen app language. null = never chosen; the app (not the server) decides
  // which UI language to show in that case (see the i18n plan's language rule).
  language:        { type: String, enum: ['en', 'he', null], default: null },
  selfiePhotoIds:  { type: [String], default: [] },
  shelfPhotoIds:   { type: [String], default: [] },
  termsAcceptedAt: { type: Date, default: null },
  privacyAcceptedAt: { type: Date, default: null },
  consentVersion: { type: String, default: null },
  city:           { type: String, trim: true, default: null },
  country:        { type: String, uppercase: true, trim: true, default: null },
  lat:            { type: Number, default: null },
  lng:            { type: Number, default: null },
  timezone:       { type: String, trim: true, default: null },
  // Absent on older accounts: read defaults without a migration/backfill script.
  notificationPrefs: { type: notificationPrefsSchema, default: undefined },
  notificationPrefsUpdatedAt: { type: Date, default: null },
}, { timestamps: true });

// Unique across accounts that actually have a Google id, and no others. This cannot be a
// sparse index: sparse only skips documents that LACK the field, and googleId used to
// default to null, so every email signup stored a present-but-null value that got indexed.
// The second email-only account then collided on googleId_1, and the signup route reported
// that E11000 as "Email already registered" — for an address nobody had ever used. In
// effect the database could hold exactly one email+password account.
// A partial filter keyed on the type excludes both null and absent values, so it also
// covers any legacy rows still carrying an explicit null.
userSchema.index(
  { googleId: 1 },
  { unique: true, partialFilterExpression: { googleId: { $type: 'string' } } }
);

module.exports = mongoose.model('User', userSchema);
