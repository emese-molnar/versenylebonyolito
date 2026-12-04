// belépési korlát: 5 hibás próbálkozás után 15 perc tiltás (IP + fiók)
const { tooManyRequests } = require('./errors');

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 5;
const attempts = new Map(); // kulcs -> { count, first, blockedUntil }

const keyOf = (ip, login) => `${ip || '-'}|${String(login || '').trim().toLowerCase()}`;

function assertAllowed(ip, login, now = Date.now()) {
    const e = attempts.get(keyOf(ip, login));
    if (e && e.blockedUntil > now) {
        const minutes = Math.ceil((e.blockedUntil - now) / 60000);
        throw tooManyRequests(`Túl sok sikertelen belépési kísérlet. Próbáld újra ${minutes} perc múlva.`);
    }
}

function recordFailure(ip, login, now = Date.now()) {
    const k = keyOf(ip, login);
    let e = attempts.get(k);
    if (!e || now - e.first > WINDOW_MS) e = { count: 0, first: now, blockedUntil: 0 };
    e.count++;
    if (e.count >= MAX_FAILS) e.blockedUntil = now + WINDOW_MS;
    attempts.set(k, e);
}

function recordSuccess(ip, login) {
    attempts.delete(keyOf(ip, login));
}

// lejárt bejegyzések törlése
setInterval(() => {
    const now = Date.now();
    for (const [k, e] of attempts) if (now - e.first > WINDOW_MS && e.blockedUntil < now) attempts.delete(k);
}, 5 * 60 * 1000).unref();

function _reset() { attempts.clear(); }

module.exports = { assertAllowed, recordFailure, recordSuccess, MAX_FAILS, _reset };
