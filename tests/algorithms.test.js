// algoritmus-tesztek
const test = require('node:test');
const assert = require('node:assert');
const { roundRobin } = require('../algorithms/roundRobin');
const { buildSingleElimination, buildDoubleElimination, seedOrder } = require('../algorithms/bracket');
const { swissPairing, pairKey } = require('../algorithms/swiss');
const { dypRound, dypPlayoffTeams } = require('../algorithms/monsterDyp');
const { assignGroups, crossSeed } = require('../algorithms/groups');
const { computeTable, eliminationPlacements } = require('../algorithms/standings');

const ids = (n) => Array.from({ length: n }, (_, i) => i + 1);

test('körmérkőzés: N(N-1)/2 meccs, mindenki mindenkivel egyszer, fordulónként egyszer játszik', () => {
    for (const n of [2, 3, 4, 5, 6, 7, 10]) {
        const games = roundRobin(ids(n));
        assert.strictEqual(games.length, n * (n - 1) / 2);
        const pairs = new Set(games.map(g => pairKey(g.team1, g.team2)));
        assert.strictEqual(pairs.size, games.length, 'nincs ismétlés');
        const rounds = new Map();
        for (const g of games) {
            if (!rounds.has(g.round)) rounds.set(g.round, new Set());
            const s = rounds.get(g.round);
            assert.ok(!s.has(g.team1) && !s.has(g.team2), 'egy fordulóban egyszer játszik');
            s.add(g.team1); s.add(g.team2);
        }
    }
    assert.strictEqual(roundRobin(ids(4), 2).length, 12, 'kétkörös');
});

test('seedOrder szabványos', () => {
    assert.deepStrictEqual(seedOrder(8), [1, 8, 4, 5, 2, 7, 3, 6]);
});

test('SKO: 2^k méret, E = 2^k - N erőnyerő, a legjobb kiemeltek kapják', () => {
    const plan = buildSingleElimination(ids(6));
    assert.strictEqual(plan.size, 8);
    assert.strictEqual(plan.byes, 2);
    assert.strictEqual(plan.matches.length, 7);
    const r1 = plan.matches.filter(m => m.round === 1);
    const byeTeams = r1.filter(m => !m.team1 || !m.team2).map(m => m.team1 || m.team2).sort();
    assert.deepStrictEqual(byeTeams, [1, 2]);
    // minden nem-döntő meccsnek van következő meccse
    assert.ok(plan.matches.filter(m => m.round < 3).every(m => m.winnerNext));
});

test('ágrajz: a 2. fordulóban nem találkozhat két erőnyerős csapat, minden sorsolt pár az 1. fordulóban játszik', () => {
    for (let n = 3; n <= 40; n++) {
        const plan = buildSingleElimination(ids(n));
        const r1 = plan.matches.filter(m => m.round === 1);
        const kind = (m) => (m.team1 && m.team2 ? 'TT' : m.team1 || m.team2 ? 'TE' : 'EE');
        for (let i = 0; i + 1 < r1.length; i += 2) {
            const pair = [kind(r1[i]), kind(r1[i + 1])].sort().join('+');
            assert.ok(!['TE+TE', 'EE+TE', 'EE+EE'].includes(pair), `N=${n}: ${pair}`);
        }
        // minden csapat pontosan egyszer szerepel
        const placed = r1.flatMap(m => [m.team1, m.team2]).filter(Boolean);
        assert.strictEqual(new Set(placed).size, n);
    }
});

test('DKO: a vigaszág 1. fordulójában a lehető legtöbb meccs van', () => {
    for (let n = 3; n <= 40; n++) {
        const plan = buildDoubleElimination(ids(n));
        const wb1Real = plan.matches.filter(m => !m.loosers && m.round === 1 && m.team1 && m.team2);
        const perTarget = new Map();
        for (const m of wb1Real) perTarget.set(m.loserNext.key, (perTarget.get(m.loserNext.key) || 0) + 1);
        const lb1Real = [...perTarget.values()].filter(v => v === 2).length;
        assert.strictEqual(lb1Real, Math.floor(wb1Real.length / 2), `N=${n}`);
    }
});

test('DKO: minden fő ági meccsnek van vesztes-átirányítása, a mérkőzésszám 2^k-ra 2N-2 (+GF)', () => {
    for (const n of [4, 8, 16]) {
        const plan = buildDoubleElimination(ids(n));
        const keys = new Set(plan.matches.map(m => m.key));
        const wb = plan.matches.filter(m => !m.loosers && !m.grandFinal);
        assert.ok(wb.every(m => m.loserNext && keys.has(m.loserNext.key)), 'vesztes él létezik');
        assert.ok(plan.matches.every(m => !m.winnerNext || keys.has(m.winnerNext.key)));
        // a nagydöntővel együtt 2N-2 meccs (az újrajátszás menet közben jön létre)
        assert.strictEqual(plan.matches.length, 2 * n - 2);
        // minden meccs bemeneti helyeire pontosan 1 forrás jut (vagy az 1. fordulóban csapat)
        const incoming = new Map();
        for (const m of plan.matches) {
            for (const e of [m.winnerNext, m.loserNext]) {
                if (!e) continue;
                const k = `${e.key}#${e.slot}`;
                incoming.set(k, (incoming.get(k) || 0) + 1);
            }
        }
        for (const m of plan.matches) {
            if (!m.loosers && m.round === 1 && !m.grandFinal) continue;
            assert.strictEqual(incoming.get(`${m.key}#1`), 1, `${m.key} 1. hely`);
            assert.strictEqual(incoming.get(`${m.key}#2`), 1, `${m.key} 2. hely`);
        }
    }
});

test('svájci párosítás: nincs ismétlés, ha elkerülhető; erőnyerő a leghátsónak', () => {
    const standings = ids(6).map(id => ({ id, points: 0 }));
    const played = new Set([pairKey(1, 2), pairKey(3, 4), pairKey(5, 6)]);
    const { pairs, bye, rematches } = swissPairing(standings, played);
    assert.strictEqual(bye, null);
    assert.strictEqual(rematches, 0);
    for (const [a, b] of pairs) assert.ok(!played.has(pairKey(a, b)));

    const odd = swissPairing(ids(5).map(id => ({ id, points: 0 })), new Set(), new Set([5]));
    assert.strictEqual(odd.bye, 4);
    assert.strictEqual(odd.pairs.length, 2);
});

test('DYP: 4-esével sorsol, pihenők rotálnak, partner-ismétlés kerülése', () => {
    const players = ids(9);
    const history = [];
    const restedCount = new Map();
    for (let r = 0; r < 4; r++) {
        const { matches, resting } = dypRound(players, history);
        assert.strictEqual(matches.length, 2);
        assert.strictEqual(resting.length, 1);
        restedCount.set(resting[0], (restedCount.get(resting[0]) || 0) + 1);
        const used = new Set();
        for (const m of matches) for (const p of [...m.teamA, ...m.teamB]) { assert.ok(!used.has(p)); used.add(p); }
        history.push(...matches);
    }
    assert.ok([...restedCount.values()].every(c => c === 1), 'mindenki legfeljebb egyszer pihent');
    const partners = history.flatMap(m => [pairKey(...m.teamA), pairKey(...m.teamB)]);
    assert.strictEqual(new Set(partners).size, partners.length, 'nincs partner-ismétlés');
    assert.deepStrictEqual(dypPlayoffTeams([1, 2, 3, 4]), [[1, 4], [2, 3]]);
});

test('csoportbeosztás kígyó-módszerrel és keresztbe sorsolás', () => {
    const groups = assignGroups(ids(8), 2);
    assert.deepStrictEqual(groups, [[1, 4, 5, 8], [2, 3, 6, 7]]);
    const rank = (arr) => arr.map(id => ({ id }));
    const order = crossSeed([rank(['A1', 'A2']), rank(['B1', 'B2']), rank(['C1', 'C2'])], 2);
    // 6 továbbjutó -> 8-as ágrajz; az első fordulóban nem lehet két azonos csoportbeli
    const seeds = seedOrder(8);
    for (let i = 0; i < 8; i += 2) {
        const a = order[seeds[i] - 1], b = order[seeds[i + 1] - 1];
        if (a && b) assert.notStrictEqual(a.group, b.group);
    }
});

test('tabella: pontok, gólkülönbség, egymás elleni eredmény', () => {
    const entries = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }, { id: 3, name: 'C' }];
    const results = [
        { a: [1], b: [2], sa: 1, sb: 0 },
        { a: [2], b: [3], sa: 5, sb: 0 },
        { a: [3], b: [1], sa: 1, sb: 0 }
    ];
    const t = computeTable(entries, results, { win: 3, draw: 1, loss: 0 }, { headToHead: true });
    assert.deepStrictEqual(t.map(r => r.id), [2, 1, 3]); // mind 3 pont, gólkülönbség dönt
    assert.strictEqual(t[0].diff, 4);
});

test('kieséses helyezések', () => {
    const m = (id, round, t1, t2, s1, s2, extra = {}) => ({ match_id: id, round_number: round, team1_id: t1, team2_id: t2, score1: s1, score2: s2, status: 1, is_grand_final: 0, is_loosers_bracket: 0, winner_next_match: 99, loser_next_match: null, ...extra });
    const matches = [
        m(1, 1, 1, 4, 2, 0), m(2, 1, 2, 3, 2, 1),
        m(3, 2, 1, 2, 0, 2, { winner_next_match: null })
    ];
    const { placements, champion } = eliminationPlacements([1, 2, 3, 4], matches);
    assert.strictEqual(champion, 2);
    assert.strictEqual(placements.get(1), 2);
    assert.strictEqual(placements.get(3), 3);
    assert.strictEqual(placements.get(4), 3);
});
