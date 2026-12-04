// bemutató adatok: demo / demo1234 fiók és néhány verseny
const db = require('../db');
const auth = require('../services/authService');
const tournaments = require('../services/tournamentService');
const engine = require('../services/engine');
const state = require('../services/stateService');

const PLAYERS = ['Kovács Bence', 'Szabó Lili', 'Tóth Márk', 'Horváth Dóra', 'Varga Ádám', 'Kiss Réka', 'Molnár Zsolt',
    'Németh Eszter', 'Farkas Gergő', 'Balogh Petra', 'Papp Levente', 'Takács Nóra', 'Juhász Dani', 'Lakatos Fanni'];

async function ensureUser(username, lastname, firstname) {
    const rows = await db.query('SELECT user_id FROM users WHERE username = ?', [username]);
    if (rows.length === 0) {
        await auth.register({ username, lastname, firstname, email: `${username}@pelda.hu`, password: 'demo1234', accept_privacy: true });
    }
    return (await db.query('SELECT user_id, username FROM users WHERE username = ?', [username]))[0];
}

// lejátszható meccsek lejátszása (limit: legfeljebb hány)
async function play(user, id, limit = Infinity, opts = {}) {
    let played = 0;
    for (let guard = 0; guard < 500 && played < limit; guard++) {
        const st = await state.buildState(id, user);
        const open = st.stages.flatMap(s => s.matches).find(m => m.status === 0 && m.team1_id && m.team2_id);
        if (open) {
            const sets = st.tournament.sets_to_win;
            const a = Math.random() < 0.55;
            let s1, s2;
            if (sets) { s1 = a ? sets : Math.floor(Math.random() * sets); s2 = a ? Math.floor(Math.random() * sets) : sets; }
            else { s1 = a ? 10 : Math.floor(Math.random() * 10); s2 = a ? Math.floor(Math.random() * 10) : 10; }
            await engine.recordResult(user, open.match_id, { score1: s1, score2: s2 });
            played++;
            continue;
        }
        if (opts.rounds && st.actions.can_next_round) { await engine.nextRound(user, id); continue; }
        if (opts.playoff && st.actions.can_start_playoff) { await engine.startPlayoff(user, id); continue; }
        break;
    }
}

async function seed() {
    const demo = await ensureUser('demo', 'Demó', 'Elek');
    const anna = await ensureUser('anna', 'Kiss', 'Anna');
    const user = { user_id: demo.user_id, username: demo.username };
    const today = new Date().toISOString().slice(0, 10);

    // 1) Lezárult DKO csocsóverseny, regisztrált játékossal
    let t = await tournaments.createTournament(user, { name: 'Csütörtöki csocsókupa', format_id: 2, sport: 'csocsó', sets_to_win: 2, event_date: today, description: 'Páros DKO, két nyert szettig.' });
    await tournaments.addEntry(user, t.tournament_id, { team_name: 'Rúdmesterek', players: ['@anna', PLAYERS[0]] });
    for (let i = 1; i < 12; i += 2) await tournaments.addEntry(user, t.tournament_id, { players: [PLAYERS[i], PLAYERS[i + 1]] });
    await engine.generateDraw(user, t.tournament_id);
    await play(user, t.tournament_id);

    // 2) Folyamatban lévő csoportkör + SKO rájátszás
    t = await tournaments.createTournament(user, { name: 'Darts liga – tavaszi forduló', format_id: 6, sport: 'darts', group_count: 2, advance_count: 2, playoff_format_id: 1, sets_to_win: 3 });
    for (let i = 0; i < 8; i++) await tournaments.addEntry(user, t.tournament_id, { players: [PLAYERS[i]] });
    await engine.generateDraw(user, t.tournament_id);
    await play(user, t.tournament_id, 7);

    // 3) Monster-DYP folyamatban
    t = await tournaments.createTournament(user, { name: 'Monster-DYP péntek', format_id: 3, sport: 'csocsó', rounds_count: 4, advance_count: 8, playoff_format_id: 1 });
    for (const p of PLAYERS.slice(0, 13)) await tournaments.addEntry(user, t.tournament_id, { players: [p] });
    await engine.generateDraw(user, t.tournament_id);
    await play(user, t.tournament_id, 5, { rounds: true });

    // 4) Svájci rendszer, lezárult
    t = await tournaments.createTournament(user, { name: 'Svájci sakk-est', format_id: 5, sport: 'sakk', rounds_count: 4, allow_draw: true, points_win: 2, points_draw: 1, points_loss: 0 });
    for (const p of PLAYERS.slice(0, 9)) await tournaments.addEntry(user, t.tournament_id, { players: [p] });
    await engine.generateDraw(user, t.tournament_id);
    await play(user, t.tournament_id, Infinity, { rounds: true });

    // 5) Nevezés alatt álló SKO verseny (online jelentkezés nyitva)
    t = await tournaments.createTournament(user, { name: 'Hétvégi egyenes kieséses kupa', format_id: 1, sport: 'csocsó', sets_to_win: 2 });
    for (let i = 0; i < 5; i++) await tournaments.addEntry(user, t.tournament_id, { players: [PLAYERS[i * 2], PLAYERS[i * 2 + 1]] });
    await tournaments.joinTournament({ user_id: anna.user_id, username: anna.username }, t.tournament_id, { team_name: 'Anna és társa', partner: 'Vendég Péter' });

    return { username: 'demo', password: 'demo1234' };
}

if (require.main === module) {
    seed()
        .then(r => { console.log(`Kész. Belépés: ${r.username} / ${r.password}`); process.exit(0); })
        .catch(err => { console.error('Hiba a bemutató adatok feltöltésekor:', err.message); process.exit(1); });
}

module.exports = { seed };
