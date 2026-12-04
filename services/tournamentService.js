// versenyek és nevezések kezelése
const db = require('../db');
const realtime = require('../realtime');
const { randomCode } = require('../utils/security');
const { badRequest, conflict, forbidden, notFound, unauthorized } = require('../utils/errors');
const { FORMAT, STATUS, getTournament, assertOrganizer, isOrganizer, toInt, cleanText, todayLocal, lockTournament } = require('./common');

// beállítások ellenőrzése formátumonként
function normalizeSettings(body, previousDate = null) {
    const formatId = toInt(body.format_id, { min: 1, max: 6, name: 'Lebonyolítási forma' });
    const s = {
        name: cleanText(body.name, { name: 'Verseny neve', max: 100, required: true }),
        format_id: formatId,
        sport: cleanText(body.sport, { name: 'Sportág', max: 50 }),
        description: cleanText(body.description, { name: 'Leírás', max: 500 }),
        event_date: null,
        sets_to_win: toInt(body.sets_to_win, { min: 1, max: 9, name: 'Nyert szettek száma', allowNull: true }),
        points_win: toInt(body.points_win ?? 3, { min: 0, max: 10, name: 'Győzelemért járó pont' }),
        points_draw: toInt(body.points_draw ?? 1, { min: 0, max: 10, name: 'Döntetlenért járó pont' }),
        points_loss: toInt(body.points_loss ?? 0, { min: 0, max: 10, name: 'Vereségért járó pont' }),
        allow_draw: body.allow_draw === true || body.allow_draw === 1 || body.allow_draw === '1' ? 1 : 0,
        rounds_count: null,
        group_count: null,
        advance_count: null,
        playoff_format_id: null
    };

    if (body.event_date) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(body.event_date)) throw badRequest('Dátum: ÉÉÉÉ-HH-NN formátumban add meg.');
        s.event_date = body.event_date;
        // múltbeli dátum nem adható meg (szerkesztéskor a régi maradhat)
        if (s.event_date < todayLocal() && s.event_date !== previousDate) {
            throw badRequest('A verseny dátuma nem lehet a mai napnál korábbi.');
        }
    }

    switch (formatId) {
        case FORMAT.SKO:
        case FORMAT.DKO:
            s.allow_draw = 0; // kieséses rendszerben nincs döntetlen
            break;
        case FORMAT.RR:
            s.rounds_count = toInt(body.rounds_count ?? 1, { min: 1, max: 2, name: 'Körök száma' });
            break;
        case FORMAT.SWISS:
            s.rounds_count = toInt(body.rounds_count, { min: 1, max: 20, name: 'Fordulók száma' });
            break;
        case FORMAT.DYP:
            // "open": szabad fordulószám, a szervező zárja le
            s.rounds_count = body.rounds_mode === 'open'
                ? null
                : toInt(body.rounds_count, { min: 1, max: 30, name: 'Fordulók száma' });
            s.advance_count = toInt(body.advance_count, { min: 4, max: 64, name: 'Rájátszásba jutók száma', allowNull: true });
            if (s.advance_count !== null) {
                if (s.advance_count % 2 !== 0) throw badRequest('Rájátszásba jutók száma: páros szám legyen (fix párosok alakulnak).');
                s.playoff_format_id = toInt(body.playoff_format_id ?? 1, { min: 1, max: 2, name: 'Rájátszás formája' });
            }
            break;
        case FORMAT.GROUPS:
            s.rounds_count = toInt(body.rounds_count ?? 1, { min: 1, max: 2, name: 'Körök száma a csoportokban' });
            s.group_count = toInt(body.group_count, { min: 1, max: 16, name: 'Csoportok száma' });
            s.advance_count = toInt(body.advance_count, { min: 1, max: 8, name: 'Csoportonként továbbjutók' });
            s.playoff_format_id = toInt(body.playoff_format_id ?? 1, { min: 1, max: 2, name: 'Rájátszás formája' });
            if (s.group_count * s.advance_count < 2) throw badRequest('Legalább 2 továbbjutó kell a rájátszáshoz.');
            break;
    }
    return s;
}

const SETTING_COLUMNS = ['name', 'format_id', 'sport', 'description', 'event_date', 'sets_to_win', 'points_win',
    'points_draw', 'points_loss', 'allow_draw', 'rounds_count', 'group_count', 'advance_count', 'playoff_format_id'];

async function createTournament(user, body) {
    if (!user) throw unauthorized('Verseny létrehozásához jelentkezz be.');
    const s = normalizeSettings(body);
    for (let attempt = 0; attempt < 5; attempt++) {
        try {
            const result = await db.query(
                `INSERT INTO tournaments (${SETTING_COLUMNS.join(', ')}, organizer_id, public_code, status)
                 VALUES (${SETTING_COLUMNS.map(() => '?').join(', ')}, ?, ?, 0)`,
                [...SETTING_COLUMNS.map(c => s[c]), user.user_id, randomCode()]
            );
            return { tournament_id: result.insertId };
        } catch (err) {
            // ütköző publikus kód esetén új kód
            if (err.code === 'ER_DUP_ENTRY' || /UNIQUE/.test(err.message)) continue;
            throw err;
        }
    }
    throw new Error('Nem sikerült egyedi publikus kódot generálni.');
}

async function updateTournament(user, id, body) {
    const t = await getTournament(id);
    assertOrganizer(t, user);
    if (t.status !== STATUS.PREPARING) throw conflict('A beállítások csak a sorsolás előtt módosíthatók.');
    const s = normalizeSettings({ ...body, format_id: body.format_id ?? t.format_id }, t.event_date ? String(t.event_date).slice(0, 10) : null);
    if (s.format_id !== t.format_id) {
        // formátumváltáskor egyéni és csapatos nevezés nem keverhető
        const entries = await db.query('SELECT COUNT(*) AS c FROM tournament_participants WHERE tournament_id = ?', [id]);
        const teams = await db.query('SELECT COUNT(*) AS c FROM teams WHERE tournament_id = ?', [id]);
        if (Number(entries[0].c) + Number(teams[0].c) > 0 && (s.format_id === FORMAT.DYP) !== (t.format_id === FORMAT.DYP)) {
            throw conflict('Nevezések után nem lehet egyéni (DYP) és csapatos formátum között váltani.');
        }
    }
    await db.query(
        `UPDATE tournaments SET ${SETTING_COLUMNS.map(c => `${c} = ?`).join(', ')} WHERE tournament_id = ?`,
        [...SETTING_COLUMNS.map(c => s[c]), id]
    );
    realtime.notify(id);
}

async function deleteTournament(user, id) {
    const t = await getTournament(id);
    assertOrganizer(t, user);
    await db.transaction(async (tx) => {
        await lockTournament(tx, t);
        await tx.query('UPDATE matches SET winner_next_match = NULL, loser_next_match = NULL WHERE tournament_id = ?', [id]);
        await tx.query('DELETE FROM matches WHERE tournament_id = ?', [id]);
        await tx.query('DELETE FROM tournaments WHERE tournament_id = ?', [id]);
    });
    realtime.notify(id);
}

async function setRegistration(user, id, open) {
    const t = await getTournament(id);
    assertOrganizer(t, user);
    if (t.status !== STATUS.PREPARING) throw conflict('A sorsolás után már nem lehet nevezni.');
    await db.query('UPDATE tournaments SET registration_open = ? WHERE tournament_id = ?', [open ? 1 : 0, id]);
    realtime.notify(id);
}

async function listTournaments(scope, user) {
    const base = `
        SELECT t.tournament_id, t.name, t.status, t.public_code, t.sport, t.event_date, t.registration_open,
               t.format_id, f.name AS format_name, u.username AS organizer_username, t.organizer_id,
               (SELECT COUNT(*) FROM tournament_participants p WHERE p.tournament_id = t.tournament_id) AS participant_count,
               (SELECT COUNT(*) FROM teams tm WHERE tm.tournament_id = t.tournament_id AND tm.stage = 1 AND tm.is_temporary = 0) AS team_count
        FROM tournaments t
        JOIN tournament_formats f ON f.format_id = t.format_id
        LEFT JOIN users u ON u.user_id = t.organizer_id`;
    let rows;
    if (scope === 'mine') {
        if (!user) throw unauthorized();
        rows = await db.query(`${base} WHERE t.organizer_id = ? ORDER BY t.tournament_id DESC`, [user.user_id]);
    } else if (scope === 'joined') {
        if (!user) throw unauthorized();
        rows = await db.query(`${base} WHERE t.tournament_id IN
            (SELECT tournament_id FROM tournament_participants WHERE user_id = ?) ORDER BY t.tournament_id DESC`, [user.user_id]);
    } else {
        rows = await db.query(`${base} ORDER BY t.status = 2, t.tournament_id DESC LIMIT 100`);
    }
    return rows.map(r => ({
        ...r,
        entry_count: r.format_id === FORMAT.DYP ? Number(r.participant_count) : Number(r.team_count)
    }));
}

// nevezések

// "@felhasználónév" regisztrált fiók, más szöveg vendégjátékos
async function createParticipant(tx, tournamentId, raw) {
    const text = cleanText(raw, { name: 'Játékos neve', max: 51, required: true });
    let userId = null;
    let displayName = text;
    if (text.startsWith('@')) {
        const rows = await tx.query('SELECT user_id, username, lastname, firstname FROM users WHERE username = ?', [text.slice(1)]);
        if (rows.length === 0) throw badRequest(`Nincs ilyen felhasználó: ${text}`);
        userId = rows[0].user_id;
        // regisztrált játékosnál a teljes név kerül be
        displayName = `${rows[0].lastname} ${rows[0].firstname}`;
        const dup = await tx.query('SELECT 1 FROM tournament_participants WHERE tournament_id = ? AND user_id = ?', [tournamentId, userId]);
        if (dup.length > 0) throw conflict(`${displayName} már nevezett erre a versenyre.`);
    } else if (displayName.length > 50) {
        throw badRequest('Játékos neve: legfeljebb 50 karakter lehet.');
    }
    const r = await tx.query(
        'INSERT INTO tournament_participants (tournament_id, user_id, display_name) VALUES (?, ?, ?)',
        [tournamentId, userId, displayName]);
    return { participant_id: r.insertId, display_name: displayName };
}

async function createEntry(tx, t, teamName, players) {
    players = (players || []).filter(p => typeof p === 'string' && p.trim());
    if (t.format_id === FORMAT.DYP) {
        if (players.length !== 1) throw badRequest('Monster-DYP versenyre egyénileg kell nevezni (egy játékos).');
        return createParticipant(tx, t.tournament_id, players[0]);
    }
    if (players.length > 2) throw badRequest('Egy csapatban legfeljebb 2 játékos lehet.');
    const members = [];
    for (const p of players) members.push(await createParticipant(tx, t.tournament_id, p));
    const name = cleanText(teamName, { name: 'Csapatnév', max: 50 }) ||
        members.map(m => m.display_name).join(' & ').slice(0, 210);
    if (!name) throw badRequest('Adj meg csapatnevet vagy legalább egy játékost.');
    const r = await tx.query('INSERT INTO teams (tournament_id, team_name, stage) VALUES (?, ?, 1)', [t.tournament_id, name]);
    for (const m of members) {
        await tx.query('INSERT INTO teammates (team_id, participant_id) VALUES (?, ?)', [r.insertId, m.participant_id]);
    }
    return { team_id: r.insertId, team_name: name };
}

async function addEntry(user, tournamentId, body) {
    const t = await getTournament(tournamentId);
    assertOrganizer(t, user);
    if (t.status !== STATUS.PREPARING) throw conflict('A sorsolás után már nem lehet nevezést felvenni.');
    const result = await db.transaction(async (tx) => { await lockTournament(tx, t); return createEntry(tx, t, body.team_name, body.players); });
    realtime.notify(tournamentId);
    return result;
}

// online nevezés: saját magát nevezi
async function joinTournament(user, tournamentId, body) {
    if (!user) throw unauthorized('A jelentkezéshez jelentkezz be.');
    const t = await getTournament(tournamentId);
    if (t.status !== STATUS.PREPARING || !t.registration_open) throw conflict('Erre a versenyre már nem lehet jelentkezni.');
    const players = [`@${user.username}`];
    if (t.format_id !== FORMAT.DYP && body.partner) players.push(body.partner);
    const result = await db.transaction(async (tx) => { await lockTournament(tx, t); return createEntry(tx, t, body.team_name, players); });
    realtime.notify(tournamentId);
    return result;
}

// előnevezés a publikus linken, fiók nélkül is
async function publicRegister(code, body, user) {
    const rows = await db.query('SELECT tournament_id FROM tournaments WHERE public_code = ?', [code]);
    if (rows.length === 0) throw notFound('Nincs ilyen verseny. Ellenőrizd a linket.');
    const t = await getTournament(rows[0].tournament_id);
    if (t.status !== STATUS.PREPARING || !t.registration_open) throw conflict('Erre a versenyre már nem lehet nevezni.');

    let players = (Array.isArray(body.players) ? body.players : [])
        .filter(p => typeof p === 'string' && p.trim()).map(p => p.trim());
    if (body.as_me) {
        if (!user) throw unauthorized('A saját fiókkal való nevezéshez jelentkezz be.');
        players = [`@${user.username}`, ...players.filter(p => p.toLowerCase() !== `@${user.username}`.toLowerCase())];
    }
    if (!user && players.some(p => p.startsWith('@'))) {
        throw badRequest('A @felhasználónév csak bejelentkezve használható. Vendégként sima nevet adj meg.');
    }
    if (players.length === 0) throw badRequest(t.format_id === FORMAT.DYP ? 'Add meg a neved.' : 'Adj meg legalább egy játékost.');

    const teamName = cleanText(body.team_name, { name: 'Csapatnév', max: 50 });
    const result = await db.transaction(async (tx) => {
        await lockTournament(tx, t);
        // ugyanazzal a névvel ne lehessen kétszer nevezni
        const name = teamName || players.map(p => p.replace(/^@/, '')).join(' & ');
        const dupSql = t.format_id === FORMAT.DYP
            ? 'SELECT 1 FROM tournament_participants WHERE tournament_id = ? AND LOWER(display_name) = LOWER(?)'
            : 'SELECT 1 FROM teams WHERE tournament_id = ? AND stage = 1 AND LOWER(team_name) = LOWER(?)';
        if ((await tx.query(dupSql, [t.tournament_id, name])).length > 0) {
            throw conflict(`„${name}” néven már neveztek erre a versenyre.`);
        }
        return createEntry(tx, t, teamName, players);
    });
    realtime.notify(t.tournament_id);
    return { ...result, tournament_id: t.tournament_id };
}

async function removeEntry(user, tournamentId, entryId) {
    if (!user) throw unauthorized();
    const t = await getTournament(tournamentId);
    if (t.status !== STATUS.PREPARING) throw conflict('A sorsolás után már nem lehet nevezést törölni.');
    const organizer = isOrganizer(t, user);

    await db.transaction(async (tx) => {
        await lockTournament(tx, t);
        if (t.format_id === FORMAT.DYP) {
            const rows = await tx.query('SELECT * FROM tournament_participants WHERE participant_id = ? AND tournament_id = ?', [entryId, tournamentId]);
            if (rows.length === 0) throw notFound('A nevezés nem található.');
            if (!organizer && rows[0].user_id !== user.user_id) throw forbidden('Csak a saját nevezésedet vonhatod vissza.');
            await tx.query('DELETE FROM tournament_participants WHERE participant_id = ?', [entryId]);
        } else {
            const rows = await tx.query('SELECT * FROM teams WHERE team_id = ? AND tournament_id = ?', [entryId, tournamentId]);
            if (rows.length === 0) throw notFound('A nevezés nem található.');
            const members = await tx.query(
                `SELECT p.participant_id, p.user_id FROM teammates tm
                 JOIN tournament_participants p ON p.participant_id = tm.participant_id WHERE tm.team_id = ?`, [entryId]);
            if (!organizer && !members.some(m => m.user_id === user.user_id)) throw forbidden('Csak a saját nevezésedet vonhatod vissza.');
            await tx.query('DELETE FROM teams WHERE team_id = ?', [entryId]);
            for (const m of members) await tx.query('DELETE FROM tournament_participants WHERE participant_id = ?', [m.participant_id]);
        }
    });
    realtime.notify(tournamentId);
}

async function setSeed(user, tournamentId, entryId, seed) {
    const t = await getTournament(tournamentId);
    assertOrganizer(t, user);
    if (t.status !== STATUS.PREPARING) throw conflict('A kiemelés csak a sorsolás előtt módosítható.');
    if (t.format_id === FORMAT.DYP) throw badRequest('Monster-DYP versenyen nincs kiemelés.');
    const value = toInt(seed, { min: 1, max: 999, name: 'Kiemelés', allowNull: true });
    const r = await db.query('UPDATE teams SET seed_position = ? WHERE team_id = ? AND tournament_id = ?', [value, entryId, tournamentId]);
    if (r.affectedRows === 0) throw notFound('A nevezés nem található.');
    realtime.notify(tournamentId);
}

module.exports = {
    normalizeSettings, createTournament, updateTournament, deleteTournament, setRegistration, listTournaments,
    addEntry, joinTournament, publicRegister, removeEntry, setSeed
};
