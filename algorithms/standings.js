// tabellák és helyezések

// győztes csapat, döntetlennél/lejátszatlannál null
function winnerOf(m) {
    if (m.status !== 1) return null;
    if (m.team1_id && !m.team2_id) return m.team1_id;
    if (m.team2_id && !m.team1_id) return m.team2_id;
    if (m.score1 === null || m.score2 === null || m.score1 === m.score2) return null;
    return m.score1 > m.score2 ? m.team1_id : m.team2_id;
}

function loserOf(m) {
    const w = winnerOf(m);
    if (!w || !m.team1_id || !m.team2_id) return null;
    return w === m.team1_id ? m.team2_id : m.team1_id;
}

// tabella; ha b üres, az a oldal erőnyerőt kapott
function computeTable(entries, results, rules, opts = {}) {
    const rows = new Map(entries.map(e => [e.id, {
        id: e.id, name: e.name, played: 0, won: 0, drawn: 0, lost: 0, byes: 0,
        scored: 0, conceded: 0, diff: 0, points: 0, buchholz: 0, opponents: []
    }]));

    for (const r of results) {
        if (r.b.length === 0) {
            for (const id of r.a) {
                const row = rows.get(id);
                if (!row) continue;
                row.byes++; row.won++; row.points += rules.win;
            }
            continue;
        }
        if (r.sa === null || r.sb === null) continue;
        const sides = [[r.a, r.b, r.sa, r.sb], [r.b, r.a, r.sb, r.sa]];
        for (const [mine, theirs, my, other] of sides) {
            for (const id of mine) {
                const row = rows.get(id);
                if (!row) continue;
                row.played++;
                row.scored += my;
                row.conceded += other;
                if (my > other) { row.won++; row.points += rules.win; }
                else if (my === other) { row.drawn++; row.points += rules.draw; }
                else { row.lost++; row.points += rules.loss; }
                row.opponents.push(...theirs);
            }
        }
    }

    for (const row of rows.values()) {
        row.diff = row.scored - row.conceded;
        if (opts.buchholz) {
            // Buchholz: ellenfelek pontjainak összege
            row.buchholz = row.opponents.reduce((s, id) => s + (rows.get(id)?.points || 0), 0);
        }
    }

    const list = [...rows.values()];

    // egymás elleni eredmény azonos pontszámnál
    const miniPoints = new Map();
    if (opts.headToHead) {
        const groups = new Map();
        for (const row of list) {
            const k = `${row.points}|${opts.buchholz ? row.buchholz : 0}`;
            if (!groups.has(k)) groups.set(k, []);
            groups.get(k).push(row.id);
        }
        for (const ids of groups.values()) {
            if (ids.length < 2) continue;
            const set = new Set(ids);
            for (const r of results) {
                if (r.b.length === 0 || r.sa === null || r.sb === null) continue;
                if (!r.a.every(id => set.has(id)) || !r.b.every(id => set.has(id))) continue;
                const pa = r.sa > r.sb ? rules.win : r.sa === r.sb ? rules.draw : rules.loss;
                const pb = r.sb > r.sa ? rules.win : r.sa === r.sb ? rules.draw : rules.loss;
                for (const id of r.a) miniPoints.set(id, (miniPoints.get(id) || 0) + pa);
                for (const id of r.b) miniPoints.set(id, (miniPoints.get(id) || 0) + pb);
            }
        }
    }

    const keys = (row) => [
        row.points,
        opts.buchholz ? row.buchholz : 0,
        opts.headToHead ? (miniPoints.get(row.id) || 0) : 0,
        row.diff,
        row.scored
    ];
    const cmp = (a, b) => {
        const ka = keys(a), kb = keys(b);
        for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return kb[i] - ka[i];
        return 0;
    };

    list.sort((a, b) => cmp(a, b) || String(a.name).localeCompare(String(b.name), 'hu'));
    list.forEach((row, i) => {
        row.rank = i > 0 && cmp(row, list[i - 1]) === 0 ? list[i - 1].rank : i + 1;
        delete row.opponents;
        if (!opts.buchholz) delete row.buchholz;
    });
    return list;
}

// meccsek átalakítása a computeTable-höz
function teamResults(matches) {
    return matches
        .filter(m => m.status === 1 && (m.team1_id || m.team2_id))
        .map(m => {
            if (!m.team2_id) return { a: [m.team1_id], b: [], sa: null, sb: null };
            if (!m.team1_id) return { a: [m.team2_id], b: [], sa: null, sb: null };
            return { a: [m.team1_id], b: [m.team2_id], sa: m.score1, sb: m.score2 };
        });
}

// kieséses helyezések: aki később esett ki, jobb helyen végez
function eliminationPlacements(teamIds, matches) {
    const eliminatedAt = new Map(); // teamId -> mikor esett ki
    let champion = null;

    for (const m of matches) {
        if (m.status !== 1) continue;
        const w = winnerOf(m);
        const l = loserOf(m);
        if (m.is_grand_final === 1) {
            if (w && w === m.team1_id) { champion = w; if (l) eliminatedAt.set(l, 1000); }
        } else if (m.is_grand_final === 2) {
            if (w) champion = w;
            if (l) eliminatedAt.set(l, 1001);
        } else if (!m.loser_next_match && l) {
            eliminatedAt.set(l, m.round_number);
        }
        if (!m.winner_next_match && !m.is_grand_final && !m.is_loosers_bracket && w) champion = w;
    }

    const placements = new Map(teamIds.map(id => [id, null]));
    if (champion) placements.set(champion, 1);
    const keysSorted = [...new Set(eliminatedAt.values())].sort((a, b) => b - a);
    let better = champion ? 1 : 0;
    // a még versenyben lévők is előrébb vannak
    const alive = teamIds.filter(id => id !== champion && !eliminatedAt.has(id)).length;
    better += alive;
    for (const key of keysSorted) {
        const ids = [...eliminatedAt.entries()].filter(([, k]) => k === key).map(([id]) => id);
        for (const id of ids) placements.set(id, better + 1);
        better += ids.length;
    }
    return { placements, champion };
}

module.exports = { winnerOf, loserOf, computeTable, teamResults, eliminationPlacements };
