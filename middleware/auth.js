// felhasználó azonosítása a Bearer tokenből
const { verifyToken } = require('../utils/security');
const { findUserById } = require('../services/authService');
const { unauthorized } = require('../utils/errors');

// req.user beállítása, ha van érvényes token
async function attachUser(req, res, next) {
    req.user = null;
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    const payload = token ? verifyToken(token) : null;
    if (payload) {
        try {
            req.user = await findUserById(payload.uid);
        } catch (err) {
            return next(err);
        }
    }
    next();
}

// csak bejelentkezve
function requireUser(req, res, next) {
    if (!req.user) return next(unauthorized());
    next();
}

module.exports = { attachUser, requireUser };
