// adatvédelmi funkciók tesztjei
const test = require('node:test');
const assert = require('node:assert');
const { db, prepare, finish } = require('./testDb');
test.before(prepare);
test.after(finish);
const auth = require('../services/authService');
const tournaments = require('../services/tournamentService');
const engine = require('../services/engine');
const state = require('../services/stateService');
const rateLimit = require('../utils/rateLimit');

const reg = (u, extra = {}) => auth.register({ username: u, lastname: 'Teszt', firstname: u, email: `${u}@example.com`, password: 'titkos123', accept_privacy: true, ...extra });
const rejects = async (p, status) => {
    await assert.rejects(p, (e) => { assert.strictEqual(e.status, status, e.message); return true; });
};

test('regisztráció csak a tájékoztató elfogadásával, az elfogadás ideje tárolódik', async () => {
    await rejects(auth.register({ username: 'nincs', lastname: 'A', firstname: 'B', email: 'nincs@example.com', password: 'titkos123' }), 400);
    await reg('elfogadta');
    const row = (await db.query('SELECT privacy_accepted_at FROM users WHERE username = ?', ['elfogadta']))[0];
    assert.ok(row.privacy_accepted_at, 'az elfogadás időpontja rögzítve');
});

test('belépési korlát: 5 hibás próbálkozás után 429, más IP-ről és helyes jelszóval később működik', async () => {
    rateLimit._reset();
    await reg('korlat');
    for (let i = 0; i < rateLimit.MAX_FAILS; i++) await rejects(auth.login({ login: 'korlat', password: 'rossz' }, '1.1.1.1'), 401);
    await rejects(auth.login({ login: 'korlat', password: 'titkos123' }, '1.1.1.1'), 429);
    const ok = await auth.login({ login: 'korlat', password: 'titkos123' }, '2.2.2.2');
    assert.ok(ok.token);
});

test('nyilvános profil: a teljes név és a felhasználónév is látszik', async () => {
    await reg('profilos');
    const foreign = await state.getProfile('profilos', null);
    assert.strictEqual(foreign.user.lastname, 'Teszt');
    assert.strictEqual(foreign.user.username, 'profilos');
    assert.strictEqual(foreign.is_self, false);
});

test('adatmódosítás és jelszócsere', async () => {
    const { user } = await reg('modosito');
    await reg('masik');
    await rejects(auth.updateMe(user, { lastname: 'Új', firstname: 'Név', email: 'masik@example.com' }), 409);
    const { user: org } = await reg('modosito_szervezo');
    const { tournament_id: tid } = await tournaments.createTournament(org, { name: 'Névcsere kupa', format_id: 1 });
    await tournaments.joinTournament(user, tid, {});
    assert.strictEqual((await state.buildState(tid, org)).entries[0].name, 'Teszt modosito', 'nevezéskor a teljes név kerül be');
    const r = await auth.updateMe(user, { lastname: 'Új', firstname: 'Név', email: 'uj@example.com' });
    assert.strictEqual(r.user.email, 'uj@example.com');
    const entry = (await state.buildState(tid, org)).entries[0];
    assert.strictEqual(entry.name, 'Új Név', 'névmódosítás után a nevezésben is az új név szerepel');
    assert.strictEqual(entry.members[0].username, 'modosito');
    await rejects(auth.changePassword(user, { current_password: 'rossz', new_password: 'ujjelszo1' }), 400);
    await rejects(auth.changePassword(user, { current_password: 'titkos123', new_password: 'rov' }), 400);
    await auth.changePassword(user, { current_password: 'titkos123', new_password: 'ujjelszo1' });
    assert.ok((await auth.login({ login: 'modosito', password: 'ujjelszo1' }, '3.3.3.3')).token);
});

test('adatexport és fióktörlés: a fiók törlődik, a teljes név és az eredmények megmaradnak', async () => {
    const { user: org } = await reg('torlo_szervezo');
    const { user: player } = await reg('torlendo');
    const { tournament_id: id } = await tournaments.createTournament(org, { name: 'Törlési kupa', format_id: 1 });
    await tournaments.joinTournament(player, id, {});
    await tournaments.addEntry(org, id, { team_name: 'Vendégek', players: ['Vendég Pali'] });
    await engine.generateDraw(org, id);
    const st = await state.buildState(id, org);
    const m = st.stages[0].matches.find(x => x.team1_id && x.team2_id);
    await engine.recordResult(org, m.match_id, { score1: 2, score2: 1 });

    const exp = await auth.exportMe(player);
    assert.strictEqual(exp.account.username, 'torlendo');
    assert.strictEqual(exp.account.password, undefined, 'a jelszó-hash nem kerül az exportba');
    assert.strictEqual(exp.participations.length, 1);
    assert.strictEqual(exp.matches.length, 1);

    await rejects(auth.deleteMe(player, { password: 'rossz' }), 400);
    await auth.deleteMe(player, { password: 'titkos123' });
    assert.strictEqual((await db.query('SELECT 1 FROM users WHERE username = ?', ['torlendo'])).length, 0);
    const after = await state.buildState(id, org);
    const mine = after.entries.find(e => e.name === 'Teszt torlendo');
    assert.ok(mine, 'a teljes név a fiók törlése után is megmarad a nevezésben');
    assert.strictEqual(mine.members[0].username, null, 'de már nem kapcsolódik fiókhoz');
    const played = after.stages[0].matches.find(x => x.match_id === m.match_id);
    assert.strictEqual(played.score1, 2, 'a mérkőzés eredménye megmarad');
    await rejects(state.getProfile('torlendo'), 404);

    // a szervező törlése után a verseny megmarad, de szervező nélkül
    await auth.deleteMe(org, { password: 'titkos123' });
    const t = (await db.query('SELECT organizer_id FROM tournaments WHERE tournament_id = ?', [id]))[0];
    assert.strictEqual(t.organizer_id, null);
});
