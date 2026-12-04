// versenymotor: sorsolás, eredményrögzítés, továbbjutás
const db = require('../db');
const realtime = require('../realtime');
const { badRequest, conflict, notFound } = require('../utils/errors');
const { FORMAT, STATUS, getTournament, assertOrganizer, selectIn, todayLocal, lockTournament } = require('./common');
const { orderForDraw, shuffle } = require('../algorithms/draw');
const { buildSingleElimination, buildDoubleElimination } = require('../algorithms/bracket');
const { roundRobin } = require('../algorithms/roundRobin');
const { swissPairing, swissFirstRound, pairKey } = require('../algorithms/swiss');
const { dypRound, dypPlayoffTeams } = require('../algorithms/monsterDyp');
const { assignGroups, crossSeed } = require('../algorithms/groups');
const { winnerOf, loserOf, computeTable, teamResults } = require('../algorithms/standings');

const rulesOf = (t) => ({ win: t.points_win, draw: t.points_draw, loss: t.points_loss });

// adatbetöltő segédek
async function loadEntryTeams(q, tournamentId) {
    return q.query('SELECT * FROM teams WHERE tournament_id = ? AND stage = 1 AND is_temporary = 0 ORDER BY team_id', [tournamentId]);
}

async function loadMatches(q, tournamentId, stage = null) {
    const sql = `SELECT * FROM matches WHERE tournament_id = ?${stage ? ' AND stage = ?' : ''}
                 ORDER BY stage, is_loosers_bracket, round_number, bracket_position, match_id`;
    return q.query(sql, stage ? [tournamentId, stage] : [tournamentId]);
}

async function insertMatch(q, m) {
    const r = await q.query(
        `INSERT INTO matches (tournament_id, stage, group_number, round_number, bracket_position,
                              team1_id, team2_id, is_loosers_bracket, is_grand_final, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        [m.tournament_id, m.stage, m.group_number ?? null, m.round_number, m.bracket_position ?? 0,
            m.team1_id ?? null, m.team2_id ?? null, m.is_loosers_bracket ? 1 : 0, m.is_grand_final ?? 0]);
    return r.insertId;
}

// ágrajz mentése: előbb a meccsek, aztán az élek
async function persistBracket(q, tournamentId, stage, plan) {
    const idByKey = {};
    for (const m of plan.matches) {
        idByKey[m.key] = await insertMatch(q, {
            tournament_id: tournamentId, stage, round_number: m.round, bracket_position: m.position,
            team1_id: m.team1 ?? null, team2_id: m.team2 ?? null,
            is_loosers_bracket: m.loosers, is_grand_final: m.grandFinal
        });
    }
    for (const m of plan.matches) {
        if (!m.winnerNext && !m.loserNext) continue;
        await q.query(
            `UPDATE matches SET winner_next_match = ?, winner_next_slot = ?, loser_next_match = ?, loser_next_slot = ?
             WHERE match_id = ?`,
            [m.winnerNext ? idByKey[m.winnerNext.key] : null, m.winnerNext ? m.winnerNext.slot : null,
                m.loserNext ? idByKey[m.loserNext.key] : null, m.loserNext ? m.loserNext.slot : null,
                idByKey[m.key]]);
    }
}

function buildBracketPlan(playoffFormatId, orderedTeamIds) {
    return playoffFormatId === FORMAT.DKO
        ? buildDoubleElimination(orderedTeamIds)
        : buildSingleElimination(orderedTeamIds);
}

async function placeTeam(q, matchId, slot, teamId) {
    await q.query(`UPDATE matches SET ${slot === 1 ? 'team1_id' : 'team2_id'} = ? WHERE match_id = ?`, [teamId, matchId]);
}

// erőnyerők és üres ágak feloldása, amíg van változás
async function resolveAutomatic(q, tournamentId) {
    for (let guard = 0; guard < 200; guard++) {
        const matches = await loadMatches(q, tournamentId);
        const feeders = new Map();
        const addFeeder = (target, slot, m) => {
            const k = `${target}#${slot}`;
            if (!feeders.has(k)) feeders.set(k, []);
            feeders.get(k).push(m);
        };
        for (const m of matches) {
            if (m.winner_next_match) addFeeder(m.winner_next_match, m.winner_next_slot, m);
            if (m.loser_next_match) addFeeder(m.loser_next_match, m.loser_next_slot, m);
        }

        let changed = false;
        for (const m of matches) {
            if (m.status !== 0) continue;
            const dead = [1, 2].map(slot => {
                const teamId = slot === 1 ? m.team1_id : m.team2_id;
                const pending = (feeders.get(`${m.match_id}#${slot}`) || []).some(f => f.status === 0);
                return !teamId && !pending;
            });
            const has1 = !!m.team1_id, has2 = !!m.team2_id;
            if (has1 && has2) continue;
            if (dead[0] && dead[1]) {
                await q.query('UPDATE matches SET status = 1 WHERE match_id = ?', [m.match_id]);
                changed = true;
            } else if ((has1 && dead[1]) || (has2 && dead[0])) {
                const winner = has1 ? m.team1_id : m.team2_id;
                await q.query('UPDATE matches SET status = 1 WHERE match_id = ?', [m.match_id]);
                if (m.winner_next_match) await placeTeam(q, m.winner_next_match, m.winner_next_slot, winner);
                changed = true;
            }
            if (changed) break; // újratöltjük az állapotot
        }
        if (!changed) return;
    }
}

// lezárult-e a verseny
async function updateCompletion(q, tournamentId) {
    const t = await getTournament(tournamentId, q);
    if (t.status === STATUS.PREPARING) return;
    const matches = await loadMatches(q, tournamentId, t.current_stage);
    const pending = matches.some(m => m.status === 0);
    const maxRound = matches.reduce((mx, m) => Math.max(mx, m.round_number), 0);
    let done = false;
    if (matches.length > 0 && !pending) {
        if (t.current_stage === 2) done = true;
        else if ([FORMAT.SKO, FORMAT.DKO, FORMAT.RR].includes(t.format_id)) done = true;
        else if (t.format_id === FORMAT.SWISS) done = maxRound >= t.rounds_count;
        else if (t.format_id === FORMAT.DYP) done = t.rounds_count !== null && maxRound >= t.rounds_count && !t.playoff_format_id;
    }
    const status = done ? STATUS.FINISHED : STATUS.RUNNING;
    if (status !== t.status) await q.query('UPDATE tournaments SET status = ? WHERE tournament_id = ?', [status, tournamentId]);
}

// DYP segédek
async function loadDypHistory(q, tournamentId) {
    const rows = await q.query(
        `SELECT m.match_id, m.team1_id, m.team2_id, tm.team_id, tm.participant_id
         FROM matches m
         JOIN teammates tm ON tm.team_id IN (m.team1_id, m.team2_id)
         WHERE m.tournament_id = ? AND m.stage = 1
         ORDER BY m.match_id, tm.participant_id`, [tournamentId]);
    const byMatch = new Map();
    for (const r of rows) {
        if (!byMatch.has(r.match_id)) byMatch.set(r.match_id, { teamA: [], teamB: [] });
        const entry = byMatch.get(r.match_id);
        (r.team_id === r.team1_id ? entry.teamA : entry.teamB).push(r.participant_id);
    }
    return [...byMatch.values()].filter(m => m.teamA.length === 2 && m.teamB.length === 2);
}

async function createTeamWithMembers(q, tournamentId, participantIds, { stage, temporary, seed = null }) {
    const people = await selectIn(q,
        'SELECT participant_id, display_name FROM tournament_participants WHERE participant_id IN (?)', participantIds);
    const name = participantIds.map(id => people.find(p => p.participant_id === id)?.display_name || '?').join(' & ').slice(0, 210);
    const r = await q.query(
        'INSERT INTO teams (tournament_id, team_name, seed_position, stage, is_temporary) VALUES (?, ?, ?, ?, ?)',
        [tournamentId, name, seed, stage, temporary ? 1 : 0]);
    for (const pid of participantIds) {
        await q.query('INSERT INTO teammates (team_id, participant_id) VALUES (?, ?)', [r.insertId, pid]);
    }
    return r.insertId;
}

async function createDypRound(q, tournamentId, roundNumber) {
    const players = await q.query('SELECT participant_id FROM tournament_participants WHERE tournament_id = ? ORDER BY participant_id', [tournamentId]);
    const history = await loadDypHistory(q, tournamentId);
    const { matches } = dypRound(players.map(p => p.participant_id), history);
    let position = 0;
    for (const m of matches) {
        const teamA = await createTeamWithMembers(q, tournamentId, m.teamA, { stage: 1, temporary: true });
        const teamB = await createTeamWithMembers(q, tournamentId, m.teamB, { stage: 1, temporary: true });
        await insertMatch(q, { tournament_id: tournamentId, stage: 1, round_number: roundNumber, bracket_position: position++, team1_id: teamA, team2_id: teamB });
    }
}

// DYP egyéni ranglista
async function dypIndividualTable(q, t) {
    const players = await q.query('SELECT participant_id AS id, display_name AS name FROM tournament_participants WHERE tournament_id = ?', [t.tournament_id]);
    const matches = await loadMatches(q, t.tournament_id, 1);
    const members = await q.query(
        `SELECT tm.team_id, tm.participant_id FROM teammates tm JOIN teams te ON te.team_id = tm.team_id
         WHERE te.tournament_id = ? AND te.is_temporary = 1`, [t.tournament_id]);
    const byTeam = new Map();
    for (const m of members) {
        if (!byTeam.has(m.team_id)) byTeam.set(m.team_id, []);
        byTeam.get(m.team_id).push(m.participant_id);
    }
    const results = matches
        .filter(m => m.status === 1 && m.team1_id && m.team2_id)
        .map(m => ({ a: byTeam.get(m.team1_id) || [], b: byTeam.get(m.team2_id) || [], sa: m.score1, sb: m.score2 }));
    return computeTable(players, results, rulesOf(t), { headToHead: false });
}

// csoporttabellák
async function groupTables(q, t) {
    const teams = await loadEntryTeams(q, t.tournament_id);
    const matches = await loadMatches(q, t.tournament_id, 1);
    const groupNumbers = [...new Set(teams.map(x => x.group_number).filter(g => g !== null))].sort((a, b) => a - b);
    return groupNumbers.map(g => ({
        group_number: g,
        table: computeTable(
            teams.filter(x => x.group_number === g).map(x => ({ id: x.team_id, name: x.team_name })),
            teamResults(matches.filter(m => m.group_number === g)),
            rulesOf(t), { headToHead: true })
    }));
}

async function swissTable(q, t) {
    const teams = await loadEntryTeams(q, t.tournament_id);
    const matches = await loadMatches(q, t.tournament_id, 1);
    return computeTable(teams.map(x => ({ id: x.team_id, name: x.team_name })), teamResults(matches), rulesOf(t), { buchholz: true });
}

// sorsolás (1. szakasz)
async function generateDraw(user, tournamentId) {
    const t = await getTournament(tournamentId);
    assertOrganizer(t, user);
    if (t.status !== STATUS.PREPARING) throw conflict('A sorsolás már megtörtént. Új sorsoláshoz előbb vond vissza a jelenlegit.');

    await db.transaction(async (tx) => {
        await lockTournament(tx, t);
        const fresh = await getTournament(tournamentId, tx);
        if (fresh.status !== STATUS.PREPARING) throw conflict('A sorsolás már megtörtént.');

        if (t.format_id === FORMAT.DYP) {
            const players = await tx.query('SELECT COUNT(*) AS c FROM tournament_participants WHERE tournament_id = ?', [tournamentId]);
            const n = Number(players[0].c);
            if (n < 4) throw badRequest('A Monster-DYP-hez legalább 4 játékos kell.');
            if (t.advance_count && t.advance_count > n) throw badRequest(`A rájátszásba jutók száma (${t.advance_count}) nem lehet több a játékosoknál (${n}).`);
            await createDypRound(tx, tournamentId, 1);
        } else {
            const teams = await loadEntryTeams(tx, tournamentId);
            const n = teams.length;
            if (n < t.min_participants) throw badRequest(`Ehhez a formátumhoz legalább ${t.min_participants} nevezés kell (most ${n} van).`);
            const ordered = orderForDraw(teams);

            if (t.format_id === FORMAT.SKO || t.format_id === FORMAT.DKO) {
                await persistBracket(tx, tournamentId, 1, buildBracketPlan(t.format_id, ordered.map(x => x.team_id)));
            } else if (t.format_id === FORMAT.RR) {
                await insertRoundRobin(tx, tournamentId, shuffle(teams), t.rounds_count || 1, null);
            } else if (t.format_id === FORMAT.SWISS) {
                const seeded = teams.some(x => x.seed_position !== null);
                const { pairs, bye } = swissFirstRound(ordered.map(x => x.team_id), seeded);
                let pos = 0;
                for (const [a, b] of pairs) await insertMatch(tx, { tournament_id: tournamentId, stage: 1, round_number: 1, bracket_position: pos++, team1_id: a, team2_id: b });
                if (bye !== null) await insertMatch(tx, { tournament_id: tournamentId, stage: 1, round_number: 1, bracket_position: pos++, team1_id: bye, team2_id: null });
            } else if (t.format_id === FORMAT.GROUPS) {
                if (n < t.group_count * 2) throw badRequest(`${t.group_count} csoporthoz legalább ${t.group_count * 2} nevezés kell.`);
                const groups = assignGroups(ordered, t.group_count);
                const smallest = Math.min(...groups.map(g => g.length));
                if (t.advance_count > smallest) throw badRequest(`Csoportonként legfeljebb ${smallest} csapat juthat tovább ennyi nevezésnél.`);
                for (let g = 0; g < groups.length; g++) {
                    for (const team of groups[g]) await tx.query('UPDATE teams SET group_number = ? WHERE team_id = ?', [g + 1, team.team_id]);
                    await insertRoundRobin(tx, tournamentId, shuffle(groups[g]), t.rounds_count || 1, g + 1);
                }
            }
        }

        await tx.query('UPDATE tournaments SET status = 1, current_stage = 1, registration_open = 0 WHERE tournament_id = ?', [tournamentId]);
        await resolveAutomatic(tx, tournamentId);
        await updateCompletion(tx, tournamentId);
    });
    realtime.notify(tournamentId);
}

async function insertRoundRobin(q, tournamentId, teams, legs, groupNumber) {
    const games = roundRobin(teams.map(x => x.team_id), legs);
    const posInRound = new Map();
    for (const g of games) {
        const pos = posInRound.get(g.round) || 0;
        posInRound.set(g.round, pos + 1);
        await insertMatch(q, { tournament_id: tournamentId, stage: 1, group_number: groupNumber, round_number: g.round, bracket_position: pos, team1_id: g.team1, team2_id: g.team2 });
    }
}

// következő forduló (svájci, DYP)
async function nextRound(user, tournamentId) {
    const t = await getTournament(tournamentId);
    assertOrganizer(t, user);
    if (![FORMAT.SWISS, FORMAT.DYP].includes(t.format_id)) throw badRequest('Ennél a formátumnál a fordulók előre generálódnak.');
    if (t.status !== STATUS.RUNNING || t.current_stage !== 1) throw conflict('A verseny nincs alapszakaszban.');

    await db.transaction(async (tx) => {
        await lockTournament(tx, t);
        const matches = await loadMatches(tx, tournamentId, 1);
        if (matches.some(m => m.status === 0)) throw conflict('Előbb rögzítsd az aktuális forduló összes eredményét.');
        const maxRound = matches.reduce((mx, m) => Math.max(mx, m.round_number), 0);
        if (t.rounds_count !== null && maxRound >= t.rounds_count) throw conflict(`Mind a ${t.rounds_count} forduló lezajlott.`);
        const next = maxRound + 1;

        if (t.format_id === FORMAT.DYP) {
            await createDypRound(tx, tournamentId, next);
        } else {
            const table = await swissTable(tx, t);
            const played = new Set(matches.filter(m => m.team1_id && m.team2_id).map(m => pairKey(m.team1_id, m.team2_id)));
            const hadBye = new Set(matches.filter(m => !m.team2_id && m.team1_id).map(m => m.team1_id));
            const { pairs, bye } = swissPairing(table.map(r => ({ id: r.id, points: r.points })), played, hadBye);
            let pos = 0;
            for (const [a, b] of pairs) await insertMatch(tx, { tournament_id: tournamentId, stage: 1, round_number: next, bracket_position: pos++, team1_id: a, team2_id: b });
            if (bye !== null) await insertMatch(tx, { tournament_id: tournamentId, stage: 1, round_number: next, bracket_position: pos++, team1_id: bye, team2_id: null });
        }
        await resolveAutomatic(tx, tournamentId);
        await updateCompletion(tx, tournamentId);
    });
    realtime.notify(tournamentId);
}

// fázisváltás: rájátszás indítása (csoportkör / DYP után)
async function startPlayoff(user, tournamentId) {
    const t = await getTournament(tournamentId);
    assertOrganizer(t, user);
    if (!t.playoff_format_id) throw badRequest('Ehhez a versenyhez nincs rájátszás beállítva.');
    if (t.status !== STATUS.RUNNING || t.current_stage !== 1) throw conflict('A rájátszás már elindult, vagy a verseny nem fut.');

    await db.transaction(async (tx) => {
        await lockTournament(tx, t);
        const matches = await loadMatches(tx, tournamentId, 1);
        if (matches.some(m => m.status === 0)) throw conflict('Előbb rögzítsd az alapszakasz összes eredményét.');
        let orderedTeamIds;

        if (t.format_id === FORMAT.GROUPS) {
            // 1) csoportok kiértékelése, 2) továbbjutók, 3) keresztbe sorsolás
            const tables = await groupTables(tx, t);
            const rankings = tables.map(g => g.table.map(r => ({ id: r.id })));
            orderedTeamIds = crossSeed(rankings, t.advance_count).map(x => x.id);
            for (let i = 0; i < orderedTeamIds.length; i++) {
                await tx.query('UPDATE teams SET seed_position = ? WHERE team_id = ?', [i + 1, orderedTeamIds[i]]);
            }
        } else if (t.format_id === FORMAT.DYP) {
            const maxRound = matches.reduce((mx, m) => Math.max(mx, m.round_number), 0);
            if (t.rounds_count !== null && maxRound < t.rounds_count) throw conflict(`Még ${t.rounds_count - maxRound} forduló hátravan.`);
            // szabad fordulószámnál ez lezárja a fordulókat
            if (t.rounds_count === null) await tx.query('UPDATE tournaments SET rounds_count = ? WHERE tournament_id = ?', [maxRound, tournamentId]);
            const table = await dypIndividualTable(tx, t);
            const top = table.slice(0, t.advance_count).map(r => r.id);
            if (top.length < 4) throw badRequest('A rájátszáshoz legalább 4 játékos kell.');
            const pairs = dypPlayoffTeams(top);
            orderedTeamIds = [];
            for (let i = 0; i < pairs.length; i++) {
                orderedTeamIds.push(await createTeamWithMembers(tx, tournamentId, pairs[i], { stage: 2, temporary: false, seed: i + 1 }));
            }
        } else {
            throw badRequest('Ennél a formátumnál nincs külön rájátszás.');
        }

        await persistBracket(tx, tournamentId, 2, buildBracketPlan(t.playoff_format_id, orderedTeamIds));
        await tx.query('UPDATE tournaments SET current_stage = 2 WHERE tournament_id = ?', [tournamentId]);
        await resolveAutomatic(tx, tournamentId);
        await updateCompletion(tx, tournamentId);
    });
    realtime.notify(tournamentId);
}

// szabad fordulószámú Monster-DYP: a fordulók lezárása
async function closeRounds(user, tournamentId) {
    const t = await getTournament(tournamentId);
    assertOrganizer(t, user);
    if (t.format_id !== FORMAT.DYP || t.rounds_count !== null) throw badRequest('Ennél a versenynél a fordulók száma előre rögzített.');
    if (t.status !== STATUS.RUNNING || t.current_stage !== 1) throw conflict('A verseny nincs alapszakaszban.');
    await db.transaction(async (tx) => {
        await lockTournament(tx, t);
        const matches = await loadMatches(tx, tournamentId, 1);
        if (matches.some(m => m.status === 0)) throw conflict('Előbb rögzítsd az aktuális forduló összes eredményét.');
        const maxRound = matches.reduce((mx, m) => Math.max(mx, m.round_number), 0);
        await tx.query('UPDATE tournaments SET rounds_count = ? WHERE tournament_id = ?', [maxRound, tournamentId]);
        await updateCompletion(tx, tournamentId);
    });
    realtime.notify(tournamentId);
}

// sorsolás visszavonása
async function resetDraw(user, tournamentId) {
    const t = await getTournament(tournamentId);
    assertOrganizer(t, user);
    await db.transaction(async (tx) => {
        await lockTournament(tx, t);
        await tx.query('UPDATE matches SET winner_next_match = NULL, loser_next_match = NULL WHERE tournament_id = ?', [tournamentId]);
        await tx.query('DELETE FROM matches WHERE tournament_id = ?', [tournamentId]);
        await tx.query('DELETE FROM teams WHERE tournament_id = ? AND (is_temporary = 1 OR stage = 2)', [tournamentId]);
        await tx.query('UPDATE teams SET group_number = NULL WHERE tournament_id = ?', [tournamentId]);
        if (t.format_id === FORMAT.GROUPS) await tx.query('UPDATE teams SET seed_position = NULL WHERE tournament_id = ?', [tournamentId]);
        await tx.query('UPDATE tournaments SET status = 0, current_stage = 1 WHERE tournament_id = ?', [tournamentId]);
    });
    realtime.notify(tournamentId);
}

// eredményrögzítés és automatikus továbbjutás

// automatikusan lezárt meccs visszanyitása, ha megváltozott a bemenete
async function reopenAutomatic(q, matchId) {
    const rows = await q.query('SELECT * FROM matches WHERE match_id = ?', [matchId]);
    const m = rows[0];
    if (!m || m.status !== 1) return;
    if (m.score1 !== null) throw conflict('A következő mérkőzés már lejátszásra került, ezért ez az eredmény már nem módosítható.');
    await q.query('UPDATE matches SET status = 0 WHERE match_id = ?', [matchId]);
    if (m.winner_next_match) {
        await placeTeam(q, m.winner_next_match, m.winner_next_slot, null);
        await reopenAutomatic(q, m.winner_next_match);
    }
}

async function assertDownstreamOpen(q, matchId) {
    if (!matchId) return;
    const rows = await q.query('SELECT status, score1 FROM matches WHERE match_id = ?', [matchId]);
    if (rows[0] && rows[0].status === 1 && rows[0].score1 !== null) {
        throw conflict('A következő mérkőzés már lejátszásra került, ezért ez az eredmény már nem módosítható.');
    }
}

async function recordResult(user, matchId, body) {
    const rows = await db.query('SELECT * FROM matches WHERE match_id = ?', [matchId]);
    if (rows.length === 0) throw notFound('A mérkőzés nem található.');
    const tournamentId = rows[0].tournament_id;
    const t = await getTournament(tournamentId);
    assertOrganizer(t, user);

    // eredményt csak a verseny napjától lehet rögzíteni
    if (t.event_date && todayLocal() < String(t.event_date).slice(0, 10)) {
        const [y, mo, d] = String(t.event_date).slice(0, 10).split('-');
        throw badRequest(`A verseny napja ${y}. ${mo}. ${d}.; eredményt csak ettől a naptól lehet rögzíteni.`);
    }

    const score1 = Number(body.score1);
    const score2 = Number(body.score2);
    if (![score1, score2].every(s => Number.isInteger(s) && s >= 0 && s <= 999)) {
        throw badRequest('Az eredmény 0 és 999 közötti egész szám lehet.');
    }

    await db.transaction(async (tx) => {
        await lockTournament(tx, t);
        const match = (await tx.query('SELECT * FROM matches WHERE match_id = ?', [matchId]))[0];
        if (!match.team1_id || !match.team2_id) throw conflict('A mérkőzés résztvevői még nem ismertek.');
        if (match.stage < t.current_stage) throw conflict('A rájátszás már elindult, az alapszakasz eredményei nem módosíthatók.');

        const elimination = match.stage === 2 || t.format_id === FORMAT.SKO || t.format_id === FORMAT.DKO;
        if (score1 === score2) {
            if (elimination) throw badRequest('Kieséses mérkőzésen nem lehet döntetlen.');
            if (!t.allow_draw) throw badRequest('Ezen a versenyen nem engedélyezett a döntetlen.');
        } else if (t.sets_to_win && Math.max(score1, score2) !== t.sets_to_win) {
            throw badRequest(`A győztesnek pontosan ${t.sets_to_win} nyert szettje kell legyen.`);
        }

        const newWinner = score1 === score2 ? null : (score1 > score2 ? match.team1_id : match.team2_id);
        const newLoser = newWinner === null ? null : (newWinner === match.team1_id ? match.team2_id : match.team1_id);

        if (match.status === 1 && elimination) {
            const oldWinner = winnerOf(match);
            if (oldWinner !== newWinner) {
                // eredményjavítás, ha a következő meccsek még nyitottak
                await assertDownstreamOpen(tx, match.winner_next_match);
                await assertDownstreamOpen(tx, match.loser_next_match);
                if (match.winner_next_match) await reopenAutomatic(tx, match.winner_next_match);
                if (match.loser_next_match) await reopenAutomatic(tx, match.loser_next_match);
                if (match.is_grand_final === 1) {
                    const reset = await tx.query('SELECT * FROM matches WHERE tournament_id = ? AND stage = ? AND is_grand_final = 2', [tournamentId, match.stage]);
                    if (reset[0] && reset[0].status === 1) throw conflict('Az újrajátszott döntő már lezajlott, a nagydöntő eredménye nem módosítható.');
                    if (reset[0]) await tx.query('DELETE FROM matches WHERE match_id = ?', [reset[0].match_id]);
                }
            }
        }

        await tx.query('UPDATE matches SET score1 = ?, score2 = ?, status = 1 WHERE match_id = ?', [score1, score2, matchId]);

        if (elimination && newWinner) {
            if (match.winner_next_match) await placeTeam(tx, match.winner_next_match, match.winner_next_slot, newWinner); // győztes: a következő meccs adott helyére
            if (match.loser_next_match) await placeTeam(tx, match.loser_next_match, match.loser_next_slot, newLoser); // DKO: vesztes a vigaszág adott helyére

            // nagydöntő: ha a vigaszágról érkező (2. hely) nyer -> újrajátszás
            if (match.is_grand_final === 1 && newWinner === match.team2_id) {
                const existing = await tx.query('SELECT 1 FROM matches WHERE tournament_id = ? AND stage = ? AND is_grand_final = 2', [tournamentId, match.stage]);
                if (existing.length === 0) {
                    await insertMatch(tx, {
                        tournament_id: tournamentId, stage: match.stage, round_number: match.round_number + 1,
                        team1_id: match.team1_id, team2_id: match.team2_id, is_grand_final: 2
                    });
                }
            }
        }

        await resolveAutomatic(tx, tournamentId); // erőnyerők láncszerű feloldása
        await updateCompletion(tx, tournamentId); // lezárult-e a verseny
    });
    realtime.notify(tournamentId);
    return { tournament_id: tournamentId };
}

module.exports = {
    generateDraw, nextRound, startPlayoff, closeRounds, resetDraw, recordResult,
    loadMatches, loadEntryTeams, dypIndividualTable, groupTables, swissTable, rulesOf, loserOf
};
