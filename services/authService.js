// regisztráció, belépés, saját fiók
const db = require('../db');
const { hashPassword, verifyPassword, signToken } = require('../utils/security');
const { badRequest, conflict, unauthorized } = require('../utils/errors');
const rateLimit = require('../utils/rateLimit');
const { cleanText } = require('./common');

const publicUser = (u) => ({ user_id: u.user_id, username: u.username, lastname: u.lastname, firstname: u.firstname, email: u.email });
const fullName = (u) => `${u.lastname} ${u.firstname}`;

function validEmail(body) {
    const email = cleanText(body.email, { name: 'E-mail cím', max: 100, required: true }).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest('Az e-mail cím formátuma hibás.');
    return email;
}

function validNewPassword(value) {
    const password = typeof value === 'string' ? value : '';
    if (password.length < 8) throw badRequest('A jelszó legalább 8 karakter legyen.');
    if (password.length > 200) throw badRequest('A jelszó legfeljebb 200 karakter lehet.');
    return password;
}

const accepted = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on';

async function register(body) {
    const username = cleanText(body.username, { name: 'Felhasználónév', max: 50, required: true });
    if (!/^[\p{L}0-9._-]{3,50}$/u.test(username)) {
        throw badRequest('Felhasználónév: 3–50 karakter, csak betű, szám, pont, kötőjel és aláhúzás.');
    }
    const lastname = cleanText(body.lastname, { name: 'Vezetéknév', max: 50, required: true });
    const firstname = cleanText(body.firstname, { name: 'Keresztnév', max: 50, required: true });
    const email = validEmail(body);
    const password = validNewPassword(body.password);
    // ÁSZF elfogadása a szerveren is kötelező
    if (!accepted(body.accept_privacy)) throw badRequest('A regisztrációhoz el kell fogadnod az ÁSZF-et és az adatkezelési tájékoztatót.');

    // kis-nagybetű független összevetés (SQLite miatt)
    const existing = await db.query('SELECT username, email FROM users WHERE LOWER(username) = LOWER(?) OR email = ?', [username, email]);
    if (existing.some(u => u.username.toLowerCase() === username.toLowerCase())) throw conflict('Ez a felhasználónév már foglalt.');
    if (existing.some(u => u.email === email)) throw conflict('Ezzel az e-mail címmel már regisztráltak.');

    let r;
    try {
        r = await db.query(
            'INSERT INTO users (username, lastname, firstname, email, password, privacy_accepted_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)',
            [username, lastname, firstname, email, hashPassword(password)]);
    } catch (err) {
        // egyidejű regisztrációnál a UNIQUE megszorítás dob hibát -> 409
        if (err.code === 'ER_DUP_ENTRY' || /UNIQUE constraint failed/.test(err.message)) {
            throw conflict('Ez a felhasználónév vagy e-mail cím már foglalt.');
        }
        throw err;
    }
    const user = { user_id: r.insertId, username, lastname, firstname, email };
    return { token: signToken({ uid: user.user_id }), user: publicUser(user) };
}

async function login(body, ip = null) {
    const loginName = typeof body.login === 'string' ? body.login.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!loginName || !password) throw badRequest('Add meg a felhasználóneved (vagy e-mail címed) és a jelszavad.');
    rateLimit.assertAllowed(ip, loginName);
    const rows = await db.query('SELECT * FROM users WHERE username = ? OR email = ?', [loginName, loginName.toLowerCase()]);
    const user = rows[0];
    if (!user || !verifyPassword(password, user.password)) {
        rateLimit.recordFailure(ip, loginName);
        throw unauthorized('Hibás felhasználónév vagy jelszó.');
    }
    rateLimit.recordSuccess(ip, loginName);
    return { token: signToken({ uid: user.user_id }), user: publicUser(user) };
}

async function findUserById(id) {
    const rows = await db.query('SELECT user_id, username, lastname, firstname, email FROM users WHERE user_id = ?', [id]);
    return rows[0] ? publicUser(rows[0]) : null;
}

// jelszó ellenőrzése érzékeny műveletek előtt
async function assertPassword(user, password) {
    if (!user) throw unauthorized();
    const rows = await db.query('SELECT password FROM users WHERE user_id = ?', [user.user_id]);
    if (!rows[0] || typeof password !== 'string' || !verifyPassword(password, rows[0].password)) {
        throw badRequest('A megadott jelenlegi jelszó hibás.');
    }
}

// adatok módosítása (helyesbítés)
async function updateMe(user, body) {
    if (!user) throw unauthorized();
    const lastname = cleanText(body.lastname, { name: 'Vezetéknév', max: 50, required: true });
    const firstname = cleanText(body.firstname, { name: 'Keresztnév', max: 50, required: true });
    const email = validEmail(body);
    const taken = await db.query('SELECT 1 FROM users WHERE email = ? AND user_id <> ?', [email, user.user_id]);
    if (taken.length > 0) throw conflict('Ezzel az e-mail címmel már regisztráltak.');
    const newName = fullName({ lastname, firstname });
    await db.transaction(async (tx) => {
        await tx.query('UPDATE users SET lastname = ?, firstname = ?, email = ? WHERE user_id = ?', [lastname, firstname, email, user.user_id]);
        // a nevezésekben is frissül a név
        const parts = await tx.query('SELECT participant_id, display_name FROM tournament_participants WHERE user_id = ?', [user.user_id]);
        for (const p of parts) {
            if (p.display_name === newName) continue;
            const teams = await tx.query('SELECT team_id FROM teammates WHERE participant_id = ?', [p.participant_id]);
            for (const t of teams) {
                await tx.query('UPDATE teams SET team_name = REPLACE(team_name, ?, ?) WHERE team_id = ?', [p.display_name, newName, t.team_id]);
            }
            await tx.query('UPDATE tournament_participants SET display_name = ? WHERE participant_id = ?', [newName, p.participant_id]);
        }
    });
    return { user: await findUserById(user.user_id) };
}

async function changePassword(user, body) {
    await assertPassword(user, body.current_password);
    const password = validNewPassword(body.new_password);
    await db.query('UPDATE users SET password = ? WHERE user_id = ?', [hashPassword(password), user.user_id]);
}

// adatexport JSON-ban
async function exportMe(user) {
    if (!user) throw unauthorized();
    const u = (await db.query(
        'SELECT user_id, username, lastname, firstname, email, created_at, privacy_accepted_at FROM users WHERE user_id = ?',
        [user.user_id]))[0];
    const participations = await db.query(
        `SELECT p.participant_id, p.display_name, p.created_at AS registered_at,
                t.tournament_id, t.name AS tournament_name, t.event_date, t.sport
         FROM tournament_participants p JOIN tournaments t ON t.tournament_id = p.tournament_id
         WHERE p.user_id = ? ORDER BY p.participant_id`, [user.user_id]);
    const pids = participations.map(p => p.participant_id);
    const matches = pids.length === 0 ? [] : await db.query(
        `SELECT DISTINCT m.match_id, m.tournament_id, m.stage, m.round_number, te1.team_name AS team1, te2.team_name AS team2,
                m.score1, m.score2
         FROM matches m
         JOIN teammates tm ON tm.team_id IN (m.team1_id, m.team2_id)
         LEFT JOIN teams te1 ON te1.team_id = m.team1_id
         LEFT JOIN teams te2 ON te2.team_id = m.team2_id
         WHERE tm.participant_id IN (?) AND m.status = 1 AND m.score1 IS NOT NULL
         ORDER BY m.tournament_id, m.match_id`, [pids]);
    const organized = await db.query(
        'SELECT tournament_id, name, created_at FROM tournaments WHERE organizer_id = ? ORDER BY tournament_id', [user.user_id]);
    return {
        exported_at: new Date().toISOString(),
        note: 'A Versenylebonyolító rendszerben rólad tárolt személyes adatok. A jelszavad csak visszafejthetetlen (hash) formában tárolódik, ezért nem szerepel itt.',
        account: u, participations, matches, organized_tournaments: organized
    };
}

// fiók törléséhez való jog
async function deleteMe(user, body) {
    await assertPassword(user, body.password);
    const affected = await db.transaction(async (tx) => {
        const u = (await tx.query('SELECT lastname, firstname FROM users WHERE user_id = ?', [user.user_id]))[0];
        const parts = await tx.query('SELECT participant_id, tournament_id FROM tournament_participants WHERE user_id = ?', [user.user_id]);
        // a név az eredményeknél megmarad
        await tx.query('UPDATE tournament_participants SET display_name = ?, user_id = NULL WHERE user_id = ?', [fullName(u), user.user_id]);
        await tx.query('UPDATE tournaments SET organizer_id = NULL WHERE organizer_id = ?', [user.user_id]);
        await tx.query('DELETE FROM users WHERE user_id = ?', [user.user_id]);
        return [...new Set(parts.map(p => p.tournament_id))];
    });
    return { tournaments: affected };
}

module.exports = { register, login, findUserById, updateMe, changePassword, exportMe, deleteMe };
