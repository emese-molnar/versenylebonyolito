// API-tesztek
const test = require('node:test');
const assert = require('node:assert');
const { db, prepare, finish } = require('./testDb');
const { pairKey } = require('../algorithms/swiss');
const { createApp } = require('../server');

let server, base;
test.before(prepare);
test.after(finish);
test.before(async () => {
    server = createApp().listen(0);
    await new Promise(r => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => server.close());

async function call(method, url, body, token) {
    const res = await fetch(base + url, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json();
    return { status: res.status, data };
}

let org, other;
async function users() {
    if (org) return;
    const a = await call('POST', '/auth/register', { username: 'szervezo', lastname: 'Kiss', firstname: 'Anna', email: 'anna@example.com', password: 'titkos123', accept_privacy: true });
    assert.strictEqual(a.status, 201, JSON.stringify(a.data));
    org = a.data.token;
    const b = await call('POST', '/auth/register', { username: 'jatekos', lastname: 'Nagy', firstname: 'Béla', email: 'bela@example.com', password: 'titkos123', accept_privacy: true });
    other = b.data.token;
}

async function makeTournament(settings, entries) {
    const c = await call('POST', '/tournaments', settings, org);
    assert.strictEqual(c.status, 201, JSON.stringify(c.data));
    const id = c.data.tournament_id;
    for (const e of entries) {
        const r = await call('POST', `/tournaments/${id}/entries`, e, org);
        assert.strictEqual(r.status, 201, JSON.stringify(r.data));
    }
    return id;
}

// eredmény minden lejátszható meccsre, decide(match) -> [s1, s2]
async function playAll(id, decide, { nextRounds = false, playoff = false } = {}) {
    for (let guard = 0; guard < 500; guard++) {
        const st = (await call('GET', `/tournaments/${id}`, null, org)).data;
        const open = st.stages.flatMap(s => s.matches).find(m => m.status === 0 && m.team1_id && m.team2_id);
        if (open) {
            const [s1, s2] = decide(open, st);
            const r = await call('POST', `/matches/${open.match_id}/result`, { score1: s1, score2: s2 }, org);
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            continue;
        }
        if (nextRounds && st.actions.can_next_round) {
            const r = await call('POST', `/tournaments/${id}/next-round`, null, org);
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            continue;
        }
        if (playoff && st.actions.can_start_playoff) {
            const r = await call('POST', `/tournaments/${id}/playoff`, null, org);
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            continue;
        }
        return st;
    }
    throw new Error('végtelen ciklus');
}

const team = (name) => ({ team_name: name });
const lowerIdWins = (m) => (m.team1_id < m.team2_id ? [2, 0] : [0, 2]);

test('regisztráció, belépés, hibás jelszó', async () => {
    await users();
    const ok = await call('POST', '/auth/login', { login: 'szervezo', password: 'titkos123', accept_privacy: true });
    assert.strictEqual(ok.status, 200);
    const bad = await call('POST', '/auth/login', { login: 'szervezo', password: 'rossz' });
    assert.strictEqual(bad.status, 401);
    const dup = await call('POST', '/auth/register', { username: 'szervezo', lastname: 'X', firstname: 'Y', email: 'x@example.com', password: 'titkos123', accept_privacy: true });
    assert.strictEqual(dup.status, 409);
    const row = (await db.query('SELECT password FROM users WHERE username = ?', ['szervezo']))[0];
    assert.ok(row.password.startsWith('scrypt$'), 'a jelszó hash-elve tárolódik');
});

test('SKO 6 csapattal: erőnyerők, továbbjutás, lezárás, helyezések', async () => {
    await users();
    const id = await makeTournament({ name: 'SKO kupa', format_id: 1, sets_to_win: 2 }, ['A', 'B', 'C', 'D', 'E', 'F'].map(team));
    const d = await call('POST', `/tournaments/${id}/draw`, null, org);
    assert.strictEqual(d.status, 200, JSON.stringify(d.data));
    // dupla sorsolás tiltva
    assert.strictEqual((await call('POST', `/tournaments/${id}/draw`, null, org)).status, 409);
    // jogosulatlan eredményrögzítés
    const m0 = d.data.stages[0].matches.find(m => m.status === 0 && m.team1_id && m.team2_id);
    assert.strictEqual((await call('POST', `/matches/${m0.match_id}/result`, { score1: 2, score2: 0 }, other)).status, 403);
    // szettszabály
    assert.strictEqual((await call('POST', `/matches/${m0.match_id}/result`, { score1: 3, score2: 0 }, org)).status, 400);
    // döntetlen tiltva
    assert.strictEqual((await call('POST', `/matches/${m0.match_id}/result`, { score1: 1, score2: 1 }, org)).status, 400);

    const st = await playAll(id, lowerIdWins);
    assert.strictEqual(st.tournament.status, 2);
    const real = st.stages[0].matches.filter(m => m.team1_id && m.team2_id);
    assert.strictEqual(real.length, 5, 'N-1 valódi mérkőzés');
    assert.strictEqual(st.final_standings[0].place, 1);
    assert.strictEqual(st.final_standings.length, 6);
    assert.deepStrictEqual(st.final_standings.map(r => r.place), [1, 2, 3, 3, 5, 5]);
});

test('SKO eredményjavítás: a győztes cseréje a következő meccsben', async () => {
    const id = await makeTournament({ name: 'Javítás', format_id: 1 }, ['A', 'B', 'C', 'D'].map(team));
    await call('POST', `/tournaments/${id}/draw`, null, org);
    let st = (await call('GET', `/tournaments/${id}`, null, org)).data;
    const first = st.stages[0].matches.find(m => m.round_number === 1);
    await call('POST', `/matches/${first.match_id}/result`, { score1: 5, score2: 3 }, org);
    st = (await call('GET', `/tournaments/${id}`, null, org)).data;
    let final = st.stages[0].matches.find(m => m.round_number === 2);
    assert.ok([final.team1_id, final.team2_id].includes(first.team1_id));
    const fix = await call('POST', `/matches/${first.match_id}/result`, { score1: 3, score2: 5 }, org);
    assert.strictEqual(fix.status, 200, JSON.stringify(fix.data));
    final = fix.data.stages[0].matches.find(m => m.round_number === 2);
    assert.ok([final.team1_id, final.team2_id].includes(first.team2_id));
    assert.ok(![final.team1_id, final.team2_id].includes(first.team1_id));
});

test('DKO 5 csapattal: vigaszág, nagydöntő újrajátszással', async () => {
    const id = await makeTournament({ name: 'DKO', format_id: 2 }, ['A', 'B', 'C', 'D', 'E'].map(team));
    await call('POST', `/tournaments/${id}/draw`, null, org);
    const st = await playAll(id, (m) => (m.is_grand_final === 1 ? [1, 3] : lowerIdWins(m)));
    assert.strictEqual(st.tournament.status, 2);
    const real = st.stages[0].matches.filter(m => m.team1_id && m.team2_id);
    assert.strictEqual(real.length, 2 * 5 - 1, 'újrajátszással 2N-1');
    assert.ok(real.some(m => m.is_grand_final === 2));
    // senki nem eshet ki egyetlen vereséggel
    const losses = new Map();
    for (const m of real) {
        const loser = m.score1 > m.score2 ? m.team2_id : m.team1_id;
        losses.set(loser, (losses.get(loser) || 0) + 1);
    }
    const champion = st.final_standings[0];
    assert.strictEqual(champion.place, 1);
    for (const [teamId, l] of losses) if (teamId !== champion.team_id) assert.strictEqual(l, 2, 'mindenki 2 vereséggel esik ki');
    assert.strictEqual(new Set(st.final_standings.map(r => r.team_id)).size, 5);
});

test('DKO 8 és 16 csapattal végigjátszva', async () => {
    for (const n of [8, 16, 11]) {
        const id = await makeTournament({ name: `DKO${n}`, format_id: 2 }, Array.from({ length: n }, (_, i) => team(`T${i}`)));
        await call('POST', `/tournaments/${id}/draw`, null, org);
        const st = await playAll(id, () => (Math.random() < 0.5 ? [1, 0] : [0, 1]));
        assert.strictEqual(st.tournament.status, 2, `DKO ${n} lezárult`);
        const real = st.stages[0].matches.filter(m => m.team1_id && m.team2_id).length;
        assert.ok(real === 2 * n - 2 || real === 2 * n - 1, `DKO ${n}: ${real} meccs`);
        assert.strictEqual(st.final_standings.length, n);
    }
});

test('körmérkőzés döntetlennel és tabellával', async () => {
    const id = await makeTournament({ name: 'RR', format_id: 4, allow_draw: true, rounds_count: 1 }, ['A', 'B', 'C', 'D', 'E'].map(team));
    await call('POST', `/tournaments/${id}/draw`, null, org);
    const st = await playAll(id, (m) => (m.match_id % 3 === 0 ? [1, 1] : lowerIdWins(m)));
    assert.strictEqual(st.tournament.status, 2);
    assert.strictEqual(st.stages[0].matches.length, 10);
    assert.strictEqual(st.stages[0].table.length, 5);
    assert.ok(st.stages[0].table.every(r => r.played === 4));
});

test('svájci rendszer 7 csapattal, 4 forduló: nincs ismétlés, erőnyerő rotál', async () => {
    const id = await makeTournament({ name: 'Svájci', format_id: 5, rounds_count: 4 }, Array.from({ length: 7 }, (_, i) => team(`S${i}`)));
    await call('POST', `/tournaments/${id}/draw`, null, org);
    const st = await playAll(id, lowerIdWins, { nextRounds: true });
    assert.strictEqual(st.tournament.status, 2);
    const ms = st.stages[0].matches;
    assert.strictEqual(Math.max(...ms.map(m => m.round_number)), 4);
    const pairs = ms.filter(m => m.team1_id && m.team2_id).map(m => pairKey(m.team1_id, m.team2_id));
    assert.strictEqual(new Set(pairs).size, pairs.length, 'nincs visszavágó');
    const byes = ms.filter(m => !m.team2_id).map(m => m.team1_id);
    assert.strictEqual(byes.length, 4);
    assert.strictEqual(new Set(byes).size, 4, 'mindenki legfeljebb egyszer erőnyerő');
    assert.ok('buchholz' in st.stages[0].table[0]);
});

test('Monster-DYP 9 játékossal, 3 forduló + SKO rájátszás (4 fő)', async () => {
    const id = await makeTournament({ name: 'DYP', format_id: 3, rounds_count: 3, advance_count: 4, playoff_format_id: 1 },
        Array.from({ length: 9 }, (_, i) => ({ players: [`Játékos ${i + 1}`] })));
    const d = await call('POST', `/tournaments/${id}/draw`, null, org);
    assert.strictEqual(d.status, 200, JSON.stringify(d.data));
    assert.strictEqual(d.data.stages[0].matches.length, 2);
    const st = await playAll(id, lowerIdWins, { nextRounds: true, playoff: true });
    assert.strictEqual(st.tournament.status, 2);
    assert.strictEqual(st.stages.length, 2);
    assert.strictEqual(st.stages[1].matches.filter(m => m.team1_id && m.team2_id).length, 1, '2 páros -> 1 döntő');
    assert.ok(st.stages[0].individual);
    assert.strictEqual(st.final_standings.length, 4 + 5);
});

test('csoportkör (3 csoport, 2 továbbjutó) + DKO rájátszás', async () => {
    const id = await makeTournament({ name: 'Csoport', format_id: 6, group_count: 3, advance_count: 2, playoff_format_id: 2 },
        Array.from({ length: 10 }, (_, i) => team(`G${i}`)));
    await call('POST', `/tournaments/${id}/draw`, null, org);
    let st = (await call('GET', `/tournaments/${id}`, null, org)).data;
    assert.strictEqual(st.stages[0].groups.length, 3);
    st = await playAll(id, lowerIdWins, { playoff: true });
    assert.strictEqual(st.tournament.status, 2);
    const playoff = st.stages[1];
    const firstRound = playoff.matches.filter(m => m.round_number === 1 && !m.is_loosers_bracket && m.team1_id && m.team2_id);
    const groupOf = new Map(st.entries.map(e => [e.entry_id, e.group_number]));
    for (const m of firstRound) assert.notStrictEqual(groupOf.get(m.team1_id), groupOf.get(m.team2_id), 'keresztbe sorsolás');
    assert.strictEqual(st.final_standings.length, 10);
});

test('online jelentkezés, nevezés törlése, publikus nézet, profil', async () => {
    const id = await makeTournament({ name: 'Nyílt', format_id: 1 }, [team('Hazai')]);
    const j = await call('POST', `/tournaments/${id}/join`, { partner: 'Vendég Pali' }, other);
    assert.strictEqual(j.status, 201, JSON.stringify(j.data));
    assert.strictEqual((await call('POST', `/tournaments/${id}/join`, {}, other)).status, 409, 'kétszer nem lehet');
    let st = (await call('GET', `/tournaments/${id}`, null, other)).data;
    assert.ok(st.viewer.my_entry_id);
    assert.strictEqual(st.actions, null, 'nem szervező: nincs kezelőgomb');
    await call('POST', `/tournaments/${id}/entries`, { players: ['@jatekos'] }, org).then(r => assert.strictEqual(r.status, 409));
    await call('POST', `/tournaments/${id}/entries`, team('Harmadik'), org);
    await call('POST', `/tournaments/${id}/draw`, null, org);
    await playAll(id, lowerIdWins);
    const pub = await call('GET', `/public/${st.tournament.public_code}`);
    assert.strictEqual(pub.status, 200);
    assert.strictEqual(pub.data.tournament.status, 2);
    const prof = await call('GET', '/users/jatekos');
    assert.strictEqual(prof.status, 200);
    assert.strictEqual(prof.data.stats.tournaments, 1);
    assert.ok(prof.data.history[0].place >= 1);
    // visszavonás + újrasorsolás
    const reset = await call('POST', `/tournaments/${id}/reset`, null, org);
    assert.strictEqual(reset.data.tournament.status, 0);
    assert.strictEqual(reset.data.stages.length, 0);
    assert.strictEqual((await call('GET', '/public/nincsilyen')).status, 404);
});

test('előnevezés a publikus linken fiók nélkül', async () => {
    const id = await makeTournament({ name: 'Publikus nevezés', format_id: 1 }, [team('Szervezői csapat')]);
    const code = (await call('GET', `/tournaments/${id}`, null, org)).data.tournament.public_code;
    const r = await call('POST', `/public/${code}/register`, { team_name: 'Vendégek', players: ['Kis Pista', 'Nagy Feri'] });
    assert.strictEqual(r.status, 201, JSON.stringify(r.data));
    assert.strictEqual((await call('POST', `/public/${code}/register`, { team_name: 'vendégek', players: ['X'] })).status, 409, 'azonos név');
    assert.strictEqual((await call('POST', `/public/${code}/register`, { players: ['@jatekos'] })).status, 400, 'vendég nem hivatkozhat fiókra');
    const me = await call('POST', `/public/${code}/register`, { as_me: true, players: ['Vendég Pali'] }, other);
    assert.strictEqual(me.status, 201, JSON.stringify(me.data));
    const pub = await call('GET', `/public/${code}`, null, other);
    assert.strictEqual(pub.data.entries.length, 3);
    assert.ok(pub.data.viewer.my_entry_id);
    assert.strictEqual(pub.data.actions, null);
    await call('PUT', `/tournaments/${id}/registration`, { open: false }, org);
    assert.strictEqual((await call('POST', `/public/${code}/register`, { players: ['Késő Béla'] })).status, 409, 'lezárt nevezés');
});

test('meccsszámok és források: "X. meccs győztese" a még üres helyeken', async () => {
    const id = await makeTournament({ name: 'Forrás', format_id: 2 }, Array.from({ length: 11 }, (_, i) => team(`F${i}`)));
    const st = (await call('POST', `/tournaments/${id}/draw`, null, org)).data;
    const ms = st.stages[0].matches;
    const numbered = ms.filter(m => m.match_no);
    assert.strictEqual(numbered.length, 2 * 11 - 2, 'minden valódi meccs kap sorszámot');
    assert.deepStrictEqual(numbered.map(m => m.match_no).sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1));
    const byNo = new Map(numbered.map(m => [m.match_no, m]));
    // minden üres hely forrása létező meccsre mutat, és az a meccs ide irányítja a csapatot
    for (const m of numbered) {
        for (const s of [m.source1, m.source2]) {
            if (!s || s.bye) continue;
            const from = byNo.get(s.match_no);
            assert.ok(from, `forrás: ${s.match_no}`);
            assert.strictEqual(s.kind === 'loser' ? from.loser_to : from.winner_to, m.match_no);
        }
    }
    // 2. fordulóban nincs olyan meccs, ahol két erőnyerős csapat már most ismert
    const r2 = ms.filter(m => m.round_number === 2 && !m.is_loosers_bracket && !m.is_grand_final);
    assert.ok(!r2.some(m => m.team1_id && m.team2_id), 'a 2. fordulóban nincs előre kész pár');
});

test('dátum: múltbéli nem adható meg, eredmény csak a verseny napjától', async () => {
    const d = (offset) => { const x = new Date(); x.setDate(x.getDate() + offset); const p = (n) => String(n).padStart(2, '0'); return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`; };
    const past = await call('POST', '/tournaments', { name: 'Múlt', format_id: 1, event_date: d(-1) }, org);
    assert.strictEqual(past.status, 400);
    const id = await makeTournament({ name: 'Jövő', format_id: 1, event_date: d(3) }, ['A', 'B', 'C'].map(team));
    const st = (await call('POST', `/tournaments/${id}/draw`, null, org)).data;
    assert.strictEqual(st.actions.can_record, false);
    assert.strictEqual(st.results_open_from, d(3));
    const m = st.stages[0].matches.find(x => x.team1_id && x.team2_id && x.status === 0);
    assert.strictEqual((await call('POST', `/matches/${m.match_id}/result`, { score1: 1, score2: 0 }, org)).status, 400);
    const today = await makeTournament({ name: 'Ma', format_id: 1, event_date: d(0) }, ['A', 'B'].map(team));
    await call('POST', `/tournaments/${today}/draw`, null, org);
    const fin = await playAll(today, lowerIdWins);
    assert.strictEqual(fin.tournament.status, 2);
});

test('Monster-DYP szabad fordulószámmal: lezárás rájátszással és anélkül', async () => {
    const players = Array.from({ length: 8 }, (_, i) => ({ players: [`P${i}`] }));
    // rájátszás nélkül: a szervező zárja le
    const a = await makeTournament({ name: 'DYP szabad', format_id: 3, rounds_mode: 'open' }, players);
    let st = (await call('POST', `/tournaments/${a}/draw`, null, org)).data;
    assert.strictEqual(st.tournament.rounds_count, null);
    for (let r = 0; r < 5; r++) {
        st = await playAll(a, lowerIdWins);
        assert.ok(st.actions.can_next_round, 'mindig sorsolható új forduló');
        assert.ok(st.actions.can_close_rounds);
        if (r < 4) await call('POST', `/tournaments/${a}/next-round`, null, org);
    }
    assert.strictEqual(st.current_round, 5);
    const closed = await call('POST', `/tournaments/${a}/close-rounds`, null, org);
    assert.strictEqual(closed.status, 200, JSON.stringify(closed.data));
    assert.strictEqual(closed.data.tournament.status, 2);
    assert.strictEqual(closed.data.tournament.rounds_count, 5);
    // rájátszással: a rájátszás indítása zárja le a fordulókat
    const b = await makeTournament({ name: 'DYP szabad + rájátszás', format_id: 3, rounds_mode: 'open', advance_count: 4, playoff_format_id: 1 }, players);
    await call('POST', `/tournaments/${b}/draw`, null, org);
    st = await playAll(b, lowerIdWins);
    await call('POST', `/tournaments/${b}/next-round`, null, org);
    st = await playAll(b, lowerIdWins);
    assert.ok(st.actions.can_start_playoff && st.actions.can_next_round);
    const po = await call('POST', `/tournaments/${b}/playoff`, null, org);
    assert.strictEqual(po.status, 200, JSON.stringify(po.data));
    assert.strictEqual(po.data.tournament.rounds_count, 2);
    st = await playAll(b, lowerIdWins);
    assert.strictEqual(st.tournament.status, 2);
});

test('adatvédelem az API-n: kötelező elfogadás, nyilvános profil, adatmódosítás, export, fióktörlés', async () => {
    const no = await call('POST', '/auth/register', { username: 'gdpr0', lastname: 'A', firstname: 'B', email: 'gdpr0@example.com', password: 'titkos123' });
    assert.strictEqual(no.status, 400, 'tájékoztató elfogadása nélkül nem lehet regisztrálni');
    const r = await call('POST', '/auth/register', { username: 'gdpr1', lastname: 'Adat', firstname: 'Védelem', email: 'gdpr1@example.com', password: 'titkos123', accept_privacy: true });
    assert.strictEqual(r.status, 201, JSON.stringify(r.data));
    const token = r.data.token;
    // nyilvános profil: a teljes név és a felhasználónév is látszik
    const pub = (await call('GET', '/users/gdpr1')).data.user;
    assert.strictEqual(pub.lastname, 'Adat');
    assert.strictEqual(pub.username, 'gdpr1');
    // adatmódosítás, jelszócsere
    const upd = await call('PUT', '/auth/me', { lastname: 'Új', firstname: 'Név', email: 'gdpr1uj@example.com' }, token);
    assert.strictEqual(upd.status, 200);
    assert.strictEqual(upd.data.user.email, 'gdpr1uj@example.com');
    assert.strictEqual((await call('PUT', '/auth/me/password', { current_password: 'rossz', new_password: 'masikjelszo' }, token)).status, 400);
    assert.strictEqual((await call('PUT', '/auth/me/password', { current_password: 'titkos123', new_password: 'masikjelszo' }, token)).status, 200);
    // adatexport letölthető fájlként
    const res = await fetch(base + '/auth/me/export', { headers: { Authorization: `Bearer ${token}` } });
    assert.strictEqual(res.status, 200);
    assert.match(res.headers.get('content-disposition') || '', /attachment/);
    assert.strictEqual((await res.json()).account.username, 'gdpr1');
    // fióktörlés jelszó-megerősítéssel
    assert.strictEqual((await call('DELETE', '/auth/me', { password: 'titkos123' }, token)).status, 400);
    assert.strictEqual((await call('DELETE', '/auth/me', { password: 'masikjelszo' }, token)).status, 200);
    assert.strictEqual((await call('GET', '/users/gdpr1')).status, 404);
    assert.strictEqual((await call('GET', '/auth/me', null, token)).status, 401, 'a törölt fiók tokenje érvénytelen');
});

test('belépési korlát az API-n: sok hibás jelszó után 429', async () => {
    await call('POST', '/auth/register', { username: 'korlatos', lastname: 'K', firstname: 'L', email: 'korlatos@example.com', password: 'titkos123', accept_privacy: true });
    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await call('POST', '/auth/login', { login: 'korlatos', password: 'rossz' })).status);
    assert.deepStrictEqual(statuses, [401, 401, 401, 401, 401, 429]);
});
