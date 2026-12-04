// közös segédfüggvények
const db = require('../db');
const { notFound, forbidden, unauthorized, badRequest, conflict } = require('../utils/errors');

const FORMAT = { SKO: 1, DKO: 2, DYP: 3, RR: 4, SWISS: 5, GROUPS: 6 };
const STATUS = { PREPARING: 0, RUNNING: 1, FINISHED: 2 };

async function getTournament(id, q = db) {
    const rows = await q.query(
        `SELECT t.*, f.code AS format_code, f.name AS format_name, f.min_participants,
                f.individual_entry, f.is_elimination, u.username AS organizer_username
         FROM tournaments t
         JOIN tournament_formats f ON f.format_id = t.format_id
         LEFT JOIN users u ON u.user_id = t.organizer_id
         WHERE t.tournament_id = ?`, [id]);
    if (rows.length === 0) throw notFound('A verseny nem található.');
    return rows[0];
}

// verseny sorának zárolása a tranzakció elején
async function lockTournament(tx, t) {
    const rows = await tx.query(
        'SELECT tournament_id, status, current_stage FROM tournaments WHERE tournament_id = ? FOR UPDATE', [t.tournament_id]); // sorzár
    if (rows.length === 0) throw notFound('A verseny nem található.');
    // a kérés a tranzakció előtt t állapotot látott; ha azóta változott: 409
    if (Number(rows[0].status) !== Number(t.status) || Number(rows[0].current_stage) !== Number(t.current_stage)) {
        throw conflict('A verseny állapota közben megváltozott. Frissítsd az oldalt, és próbáld újra.');
    }
    return rows[0];
}

function isOrganizer(t, user) {
    return !!user && t.organizer_id === user.user_id;
}

function assertOrganizer(t, user) {
    if (!user) throw unauthorized();
    if (!isOrganizer(t, user)) throw forbidden('Ezt csak a verseny szervezője teheti meg.');
}

// üres tömbbel az IN (?) hibás SQL lenne
async function selectIn(q, sqlWithIn, values, extraParams = []) {
    if (!values || values.length === 0) return [];
    return q.query(sqlWithIn, [...extraParams, values]);
}

function toInt(value, { min, max, name, allowNull = false }) {
    if (value === undefined || value === null || value === '') {
        if (allowNull) return null;
        throw badRequest(`${name}: kötelező megadni.`);
    }
    const n = Number(value);
    if (!Number.isInteger(n) || n < min || n > max) {
        throw badRequest(`${name}: ${min} és ${max} közötti egész szám lehet.`);
    }
    return n;
}

function cleanText(value, { name, max, required = false }) {
    const s = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
    if (!s) {
        if (required) throw badRequest(`${name}: kötelező megadni.`);
        return null;
    }
    if (s.length > max) throw badRequest(`${name}: legfeljebb ${max} karakter lehet.`);
    return s;
}

// mai dátum (ÉÉÉÉ-HH-NN)
function todayLocal(now = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

module.exports = { lockTournament, todayLocal, FORMAT, STATUS, getTournament, isOrganizer, assertOrganizer, selectIn, toInt, cleanText };
