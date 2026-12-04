// lekérdezések: verseny állapota, végeredmény, profilstatisztika
const db = require('../db');
const { notFound } = require('../utils/errors');
const { FORMAT, STATUS, getTournament, isOrganizer, selectIn, todayLocal } = require('./common');
const engine = require('./engine');
const { computeTable, teamResults, eliminationPlacements } = require('../algorithms/standings');
const { annotateMatches } = require('../algorithms/matchFlow');

async function loadEntries(t) {
    if (t.format_id === FORMAT.DYP) {
        const rows = await db.query(
            `SELECT p.participant_id, p.display_name, p.user_id, u.username
             FROM tournament_participants p LEFT JOIN users u ON u.user_id = p.user_id
             WHERE p.tournament_id = ? ORDER BY p.participant_id`, [t.tournament_id]);
        return rows.map(r => ({
            entry_id: r.participant_id, name: r.display_name, seed_position: null,
            members: [{ participant_id: r.participant_id, name: r.display_name, username: r.username, user_id: r.user_id }]
        }));
    }
    const teams = await engine.loadEntryTeams(db, t.tournament_id);
    const members = await loadMembers(teams.map(x => x.team_id));
    return teams.map(x => ({
        entry_id: x.team_id, name: x.team_name, seed_position: x.seed_position, group_number: x.group_number,
        members: members.get(x.team_id) || []
    }));
}

async function loadMembers(teamIds) {
    const rows = await selectIn(db,
        `SELECT tm.team_id, p.participant_id, p.display_name, p.user_id, u.username
         FROM teammates tm
         JOIN tournament_participants p ON p.participant_id = tm.participant_id
         LEFT JOIN users u ON u.user_id = p.user_id
         WHERE tm.team_id IN (?) ORDER BY p.participant_id`, teamIds);
    const map = new Map();
    for (const r of rows) {
        if (!map.has(r.team_id)) map.set(r.team_id, []);
        map.get(r.team_id).push({ participant_id: r.participant_id, name: r.display_name, username: r.username, user_id: r.user_id });
    }
    return map;
}

function publicMatch(m, teamNames, flow) {
    return {
        ...(flow.get(m.match_id) || {}),
        match_id: m.match_id, stage: m.stage, group_number: m.group_number, round_number: m.round_number,
        bracket_position: m.bracket_position, team1_id: m.team1_id, team2_id: m.team2_id,
        team1_name: m.team1_id ? teamNames.get(m.team1_id) : null,
        team2_name: m.team2_id ? teamNames.get(m.team2_id) : null,
        score1: m.score1, score2: m.score2, status: m.status,
        is_loosers_bracket: m.is_loosers_bracket, is_grand_final: m.is_grand_final,
        winner_next_match: m.winner_next_match, winner_next_slot: m.winner_next_slot,
        loser_next_match: m.loser_next_match, loser_next_slot: m.loser_next_slot,
        is_bye: m.status === 1 && (!m.team1_id || !m.team2_id)
    };
}

// végeredmény (helyezések)
async function finalStandings(t, ctx) {
    const { teams, matches, members } = ctx;
    const teamById = new Map(teams.map(x => [x.team_id, x]));
    const pidsOfTeam = (id) => (members.get(id) || []).map(m => m.participant_id);
    const fromPlacements = (ids, stageMatches) => {
        const { placements } = eliminationPlacements(ids, stageMatches);
        return ids.map(id => ({ team_id: id, place: placements.get(id), name: teamById.get(id)?.team_name, participant_ids: pidsOfTeam(id) }))
            .filter(r => r.place !== null)
            .sort((a, b) => a.place - b.place);
    };
    const entryTeams = teams.filter(x => x.stage === 1 && !x.is_temporary);

    switch (t.format_id) {
        case FORMAT.SKO:
        case FORMAT.DKO:
            return fromPlacements(entryTeams.map(x => x.team_id), matches.filter(m => m.stage === 1));
        case FORMAT.RR:
        case FORMAT.SWISS: {
            const table = computeTable(entryTeams.map(x => ({ id: x.team_id, name: x.team_name })),
                teamResults(matches), engine.rulesOf(t), { headToHead: t.format_id === FORMAT.RR, buchholz: t.format_id === FORMAT.SWISS });
            return table.map(r => ({ team_id: r.id, place: r.rank, name: r.name, participant_ids: pidsOfTeam(r.id) }));
        }
        case FORMAT.GROUPS: {
            const playoffIds = entryTeams.filter(x => x.seed_position !== null && matches.some(m => m.stage === 2 && (m.team1_id === x.team_id || m.team2_id === x.team_id))).map(x => x.team_id);
            const top = fromPlacements(playoffIds, matches.filter(m => m.stage === 2));
            const tables = await engine.groupTables(db, t);
            const rest = tables.flatMap(g => g.table.filter(r => !playoffIds.includes(r.id)))
                .sort((a, b) => a.rank - b.rank || b.points - a.points || b.diff - a.diff || b.scored - a.scored);
            let place = top.length;
            const restRows = rest.map((r, i) => {
                const prev = rest[i - 1];
                if (!prev || prev.rank !== r.rank || prev.points !== r.points || prev.diff !== r.diff || prev.scored !== r.scored) place = top.length + i + 1;
                return { team_id: r.id, place, name: r.name, participant_ids: pidsOfTeam(r.id) };
            });
            return [...top, ...restRows];
        }
        case FORMAT.DYP: {
            const table = await engine.dypIndividualTable(db, t);
            if (!t.playoff_format_id) return table.map(r => ({ place: r.rank, name: r.name, participant_ids: [r.id] }));
            const playoffTeams = teams.filter(x => x.stage === 2);
            // rájátszásban a páros mindkét tagja megkapja a helyezést
            const top = fromPlacements(playoffTeams.map(x => x.team_id), matches.filter(m => m.stage === 2))
                .flatMap(r => (members.get(r.team_id) || []).map(p => ({ place: r.place, name: p.name, team_name: r.name, participant_ids: [p.participant_id] })));
            const inPlayoff = new Set(top.flatMap(r => r.participant_ids));
            const rest = table.filter(r => !inPlayoff.has(r.id));
            const base = top.length;
            let place = base;
            return [...top, ...rest.map((r, i) => {
                if (i === 0 || rest[i - 1].rank !== r.rank) place = base + i + 1;
                return { place, name: r.name, participant_ids: [r.id] };
            })];
        }
    }
    return [];
}

async function loadContext(t) {
    const teams = await db.query('SELECT * FROM teams WHERE tournament_id = ? ORDER BY team_id', [t.tournament_id]);
    const matches = await engine.loadMatches(db, t.tournament_id);
    const members = await loadMembers(teams.map(x => x.team_id));
    return { teams, matches, members };
}

// a verseny teljes állapota (kezelő és publikus nézet)
async function buildState(tournamentId, user) {
    const t = await getTournament(tournamentId);
    const ctx = await loadContext(t);
    const teamNames = new Map(ctx.teams.map(x => [x.team_id, x.team_name]));
    const entries = await loadEntries(t);
    const flow = annotateMatches(ctx.matches);
    const matches = ctx.matches.map(m => publicMatch(m, teamNames, flow));
    const stage1 = ctx.matches.filter(m => m.stage === 1);
    const stages = [];

    if (stage1.length > 0) {
        const s = { stage: 1, matches: matches.filter(m => m.stage === 1) };
        switch (t.format_id) {
            case FORMAT.SKO:
            case FORMAT.DKO: {
                s.type = 'bracket';
                s.bracket = t.format_id === FORMAT.DKO ? 'DKO' : 'SKO';
                s.title = 'Ágrajz';
                break;
            }
            case FORMAT.RR: {
                s.type = 'rounds';
                s.title = 'Körmérkőzés';
                s.table = computeTable(ctx.teams.filter(x => !x.is_temporary).map(x => ({ id: x.team_id, name: x.team_name })),
                    teamResults(stage1), engine.rulesOf(t), { headToHead: true });
                break;
            }
            case FORMAT.SWISS: {
                s.type = 'rounds';
                s.title = 'Svájci fordulók';
                s.table = await engine.swissTable(db, t);
                break;
            }
            case FORMAT.DYP: {
                s.type = 'rounds';
                s.title = 'Monster-DYP fordulók';
                s.individual = true;
                s.table = await engine.dypIndividualTable(db, t);
                break;
            }
            case FORMAT.GROUPS: {
                s.type = 'groups';
                s.title = 'Csoportkör';
                s.groups = await engine.groupTables(db, t);
                break;
            }
        }
        stages.push(s);
    }
    if (ctx.matches.some(m => m.stage === 2)) {
        stages.push({
            stage: 2, type: 'bracket', title: 'Rájátszás',
            bracket: t.playoff_format_id === FORMAT.DKO ? 'DKO' : 'SKO',
            matches: matches.filter(m => m.stage === 2)
        });
    }

    // kieséses szakasznál helyezések is
    for (const s of stages) {
        if (s.type !== 'bracket') continue;
        const stageMatches = ctx.matches.filter(m => m.stage === s.stage);
        const ids = [...new Set(stageMatches.flatMap(m => [m.team1_id, m.team2_id]).filter(Boolean))];
        const { champion } = eliminationPlacements(ids, stageMatches);
        s.champion = champion ? { team_id: champion, name: teamNames.get(champion) } : null;
    }

    const organizer = isOrganizer(t, user);
    const stage1Matches = ctx.matches.filter(m => m.stage === 1);
    const maxRound = stage1Matches.reduce((mx, m) => Math.max(mx, m.round_number), 0);
    const stage1Done = stage1Matches.length > 0 && stage1Matches.every(m => m.status === 1);

    // eredményt csak a verseny napjától lehet rögzíteni
    const eventDay = t.event_date ? String(t.event_date).slice(0, 10) : null;
    const resultsOpen = !eventDay || todayLocal() >= eventDay;

    const myEntry = user ? entries.find(e => e.members.some(m => m.user_id === user.user_id)) : null;

    return {
        tournament: {
            tournament_id: t.tournament_id, name: t.name, status: t.status, format_id: t.format_id,
            format_code: t.format_code, format_name: t.format_name, sport: t.sport, description: t.description,
            event_date: t.event_date, public_code: t.public_code, organizer_username: t.organizer_username,
            registration_open: t.registration_open, sets_to_win: t.sets_to_win, points_win: t.points_win,
            points_draw: t.points_draw, points_loss: t.points_loss, allow_draw: t.allow_draw,
            rounds_count: t.rounds_count, group_count: t.group_count, advance_count: t.advance_count,
            playoff_format_id: t.playoff_format_id, current_stage: t.current_stage,
            individual_entry: t.individual_entry, min_participants: t.min_participants
        },
        entries: entries.map(e => ({ ...e, members: e.members.map(({ user_id, ...rest }) => rest) })),
        stages,
        current_round: maxRound,
        results_open_from: resultsOpen ? null : eventDay,
        final_standings: t.status === STATUS.FINISHED ? (await finalStandings(t, ctx)).map(({ participant_ids, ...r }) => r) : null,
        viewer: {
            is_organizer: organizer,
            logged_in: !!user,
            my_entry_id: myEntry ? myEntry.entry_id : null
        },
        actions: organizer ? {
            can_edit: t.status === STATUS.PREPARING,
            can_draw: t.status === STATUS.PREPARING,
            can_reset: t.status !== STATUS.PREPARING,
            can_next_round: t.status === STATUS.RUNNING && t.current_stage === 1 &&
                [FORMAT.SWISS, FORMAT.DYP].includes(t.format_id) && stage1Done && (t.rounds_count === null || maxRound < t.rounds_count),
            can_start_playoff: t.status === STATUS.RUNNING && t.current_stage === 1 && !!t.playoff_format_id && stage1Done &&
                (t.format_id === FORMAT.GROUPS || (t.format_id === FORMAT.DYP && (t.rounds_count === null || maxRound >= t.rounds_count))),
            // szabad fordulószám, rájátszás nélkül: a szervező zárja le
            can_close_rounds: t.status === STATUS.RUNNING && t.current_stage === 1 && t.format_id === FORMAT.DYP &&
                t.rounds_count === null && !t.playoff_format_id && stage1Done,
            can_record: t.status !== STATUS.PREPARING && resultsOpen
        } : null
    };
}

async function buildPublicState(code, user = null) {
    const rows = await db.query('SELECT tournament_id FROM tournaments WHERE public_code = ?', [code]);
    if (rows.length === 0) throw notFound('Nincs ilyen verseny. Ellenőrizd a linket.');
    const st = await buildState(rows[0].tournament_id, user);
    st.actions = null; // a publikus nézetben nincs kezelés
    return st;
}

// játékosprofil és statisztikák
async function getProfile(username, viewer = null) {
    const users = await db.query('SELECT user_id, username, lastname, firstname, created_at FROM users WHERE username = ?', [username]);
    if (users.length === 0) throw notFound('Nincs ilyen felhasználó.');
    const u = users[0];

    const participations = await db.query(
        `SELECT p.participant_id, p.tournament_id FROM tournament_participants p WHERE p.user_id = ?`, [u.user_id]);
    const pids = participations.map(p => p.participant_id);
    const myTeams = await selectIn(db, 'SELECT team_id, participant_id FROM teammates WHERE participant_id IN (?)', pids);
    const teamIds = myTeams.map(x => x.team_id);

    const stats = { tournaments: participations.length, played: 0, won: 0, drawn: 0, lost: 0, scored: 0, conceded: 0, titles: 0, podiums: 0 };
    // lejátszott meccsek (erőnyerő nélkül)
    const teamSet = new Set(teamIds);
    const tournamentIds = [...new Set(participations.map(p => p.tournament_id))];
    const relevant = (await selectIn(db,
        `SELECT * FROM matches WHERE tournament_id IN (?) AND status = 1
         AND team1_id IS NOT NULL AND team2_id IS NOT NULL AND score1 IS NOT NULL`, tournamentIds))
        .filter(m => teamSet.has(m.team1_id) || teamSet.has(m.team2_id));
    for (const m of relevant) {
        const mine1 = teamSet.has(m.team1_id);
        const my = mine1 ? m.score1 : m.score2;
        const other = mine1 ? m.score2 : m.score1;
        stats.played++;
        stats.scored += my;
        stats.conceded += other;
        if (my > other) stats.won++;
        else if (my === other) stats.drawn++;
        else stats.lost++;
    }
    stats.win_rate = stats.played ? Math.round((stats.won / stats.played) * 100) : null;

    const history = [];
    for (const p of participations) {
        const t = await getTournament(p.tournament_id);
        let place = null;
        if (t.status === STATUS.FINISHED) {
            const ctx = await loadContext(t);
            const standings = await finalStandings(t, ctx);
            const row = standings.find(r => r.participant_ids.includes(p.participant_id));
            place = row ? row.place : null;
            if (place === 1) stats.titles++;
            if (place !== null && place <= 3) stats.podiums++;
        }
        history.push({
            tournament_id: t.tournament_id, name: t.name, public_code: t.public_code, format_name: t.format_name,
            status: t.status, event_date: t.event_date, sport: t.sport, place
        });
    }
    history.sort((a, b) => b.tournament_id - a.tournament_id);

    const organized = await db.query(
        `SELECT t.tournament_id, t.name, t.status, t.public_code, f.name AS format_name
         FROM tournaments t JOIN tournament_formats f ON f.format_id = t.format_id
         WHERE t.organizer_id = ? ORDER BY t.tournament_id DESC`, [u.user_id]);

    const isSelf = !!viewer && viewer.user_id === u.user_id;
    return {
        is_self: isSelf,
        user: { username: u.username, lastname: u.lastname, firstname: u.firstname, member_since: u.created_at },
        stats, history, organized
    };
}

module.exports = { buildState, buildPublicState, getProfile };
