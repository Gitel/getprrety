const jwt = require('jsonwebtoken');
const User = require('../models/User');

module.exports = async function requireAuth(req, res, next) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'No token provided', code: 'auth_required' });
  }
  const token = header.slice(7);
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token', code: 'auth_invalid' });
  }
  // A deleted account's JWT still has a valid signature. Check existence so old
  // sessions cannot access protected routes or recreate data after deletion.
  if (!req.user || typeof req.user.id !== 'string')
    return res.status(401).json({ error: 'Invalid or expired token', code: 'auth_invalid' });
  try {
    if (!await User.exists({ _id: req.user.id }))
      return res.status(401).json({ error: 'Invalid or expired token', code: 'auth_invalid' });
  } catch {
    return res.status(503).json({ error: 'Unable to verify account', code: 'auth_unavailable' });
  }
  next();
};
