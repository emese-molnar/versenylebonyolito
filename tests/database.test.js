// adatbázis-tesztek (az egyidejűségiek csak MySQL-en futnak)
const test = require('node:test');
const assert = require('node:assert');
const { db, isMysql, prepare, finish } = require('./testDb');
test.before(prepare);
test.after(finish);

const auth = require('../services/authService');
const tournaments = require('../services/tournamentService');
const engine = require('../services/engine');

const onlyMysql = isMysql ? false : 'csak MySQL-en értelmezhető (npm run test:mysql)';

const reg = (u, extra = {}) => auth.register({ username: u, lastname: 'Teszt', firstname: u, email: `${u}@example.com`, password: 'titkos123', accept_privacy: true, ...extra });

async function skoWithTeams(org, name, teamNames) {
    const { tournament_id: id } = await tournaments.createTournament(org, { name, format_id: 1 });
    for (const t of teamNames) await tournaments.addEntry(org, id, { team_name: t, players: [`${t} játékos`] });
    return id;
}

test('tranzakció: hiba esetén minden módosítás visszavonódik (rollback)', async () => {
    await assert.rejects(db.transaction(async (tx) => {
        await tx.query(
            'INSERT INTO users (username, lastname, firstname, email, password) VALUES (?, ?, ?, ?, ?)',
            ['rollback_teszt', 'Teszt', 'Elek', 'rollback@example.com', 'x']);
        throw new Error('szándékos hiba a tranzakció közepén');
    }), /szándékos hiba/);
    const rows = await db.query('SELECT 1 FROM users WHERE username = ?', ['rollback_teszt']);
    assert.strictEqual(rows.length, 0, 'a tranzakcióban beszúrt sor nem maradhat meg');
});

test('külső kulcs: nem létező versenyre hivatkozó csapat nem szúrható be', async () => {
    await assert.rejects(
        db.query('INSERT INTO teams (tournament_id, team_name) VALUES (?, ?)', [999999, 'Szellemcsapat']),
        (err) => /foreign key|FOREIGN KEY/i.test(err.message) || err.code === 'ER_NO_REFERENCED_ROW_2');
});

test('egyedi megszorítás: az adatbázis szintjén sem lehet két azonos felhasználónév', async () => {
    const insert = () => db.query(
        'INSERT INTO users (username, lastname, firstname, email, password) VALUES (?, ?, ?, ?, ?)',
        ['egyedi_nev', 'Teszt', 'Elek', `egyedi${Math.random()}@example.com`, 'x']);
    await insert();
    await assert.rejects(insert(), (err) => err.code === 'ER_DUP_ENTRY' || /UNIQUE/.test(err.message));
});

test('kis- és nagybetű: a felhasználónév foglaltsága nem függ a kis- és nagybetűktől', async () => {
    await reg('Kovacs');
    await assert.rejects(reg('kovacs', { email: 'kovacs2@example.com' }), (e) => e.status === 409);
});

test('karakterkódolás: ékezetes és többbájtos (utf8mb4) szövegek épen tárolódnak', async () => {
    const { user } = await reg('ekezetes', { lastname: 'Árvíztűrő', firstname: 'Tükörfúrógép' });
    const row = (await db.query('SELECT lastname, firstname FROM users WHERE user_id = ?', [user.user_id]))[0];
    assert.strictEqual(row.lastname, 'Árvíztűrő');
    assert.strictEqual(row.firstname, 'Tükörfúrógép');

    const id = await skoWithTeams(user, 'Ékezetes kupa', ['Őrült Gólvágók ⚽', 'Ütős Ügyesek 🏓']);
    const names = (await db.query('SELECT team_name FROM teams WHERE tournament_id = ? ORDER BY team_id', [id])).map(r => r.team_name);
    assert.deepStrictEqual(names, ['Őrült Gólvágók ⚽', 'Ütős Ügyesek 🏓']);
});

test('egyidejű sorsolás: két párhuzamos kérésből csak az egyik hajtódik végre', { skip: onlyMysql }, async () => {
    const { user: org } = await reg('parhuzamos_sorsolo');
    const id = await skoWithTeams(org, 'Párhuzamos sorsolás', ['A', 'B', 'C', 'D']);

    const results = await Promise.allSettled([engine.generateDraw(org, id), engine.generateDraw(org, id)]);
    const ok = results.filter(r => r.status === 'fulfilled');
    const failed = results.filter(r => r.status === 'rejected');
    assert.strictEqual(ok.length, 1, 'pontosan egy sorsolás sikerülhet');
    assert.strictEqual(failed.length, 1);
    assert.strictEqual(failed[0].reason.status, 409, String(failed[0].reason));

    const matches = await db.query('SELECT COUNT(*) AS c FROM matches WHERE tournament_id = ?', [id]);
    assert.strictEqual(Number(matches[0].c), 3, '4 csapatos egyenes kiesésnél 3 mérkőzés jön létre, nem duplán');
});

test('egyidejű eredményrögzítés ugyanarra a mérkőzésre: az ágrajz konzisztens marad', { skip: onlyMysql }, async () => {
    const { user: org } = await reg('parhuzamos_rogzito');
    const id = await skoWithTeams(org, 'Párhuzamos eredmény', ['A', 'B', 'C', 'D']);
    await engine.generateDraw(org, id);
    const m = (await db.query(
        'SELECT * FROM matches WHERE tournament_id = ? AND team1_id IS NOT NULL AND team2_id IS NOT NULL AND winner_next_match IS NOT NULL ORDER BY match_id LIMIT 1', [id]))[0];

    // két telefonról egyszerre érkezik eltérő eredmény ugyanarra a mérkőzésre
    const results = await Promise.allSettled([
        engine.recordResult(org, m.match_id, { score1: 2, score2: 0 }),
        engine.recordResult(org, m.match_id, { score1: 0, score2: 2 })
    ]);
    for (const r of results) {
        if (r.status === 'rejected') assert.strictEqual(r.reason.status, 409, String(r.reason));
    }
    assert.ok(results.some(r => r.status === 'fulfilled'), 'legalább az egyik rögzítés sikerül');

    const after = (await db.query('SELECT * FROM matches WHERE match_id = ?', [m.match_id]))[0];
    const winner = after.score1 > after.score2 ? after.team1_id : after.team2_id;
    const loser = winner === after.team1_id ? after.team2_id : after.team1_id;
    const next = (await db.query('SELECT * FROM matches WHERE match_id = ?', [after.winner_next_match]))[0];
    const placed = Number(after.winner_next_slot) === 1 ? next.team1_id : next.team2_id;
    assert.strictEqual(placed, winner, 'a következő mérkőzésbe az elmentett eredmény győztese került');
    assert.notStrictEqual(next.team1_id, loser, 'a vesztes nem kerülhetett tovább');
    assert.notStrictEqual(next.team2_id, loser, 'a vesztes nem kerülhetett tovább');
});

test('egyidejű regisztráció azonos névvel: egy sikeres, a többi 409, szerverhiba nélkül', { skip: onlyMysql }, async () => {
    const attempts = [1, 2, 3].map(i => reg('versenyfuto', { email: `versenyfuto${i}@example.com` }));
    const results = await Promise.allSettled(attempts);
    assert.strictEqual(results.filter(r => r.status === 'fulfilled').length, 1);
    for (const r of results.filter(x => x.status === 'rejected')) assert.strictEqual(r.reason.status, 409, String(r.reason));
    const rows = await db.query('SELECT COUNT(*) AS c FROM users WHERE username = ?', ['versenyfuto']);
    assert.strictEqual(Number(rows[0].c), 1);
});
