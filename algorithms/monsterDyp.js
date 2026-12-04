// Monster-DYP sorsolás: partner- és ellenfél-ismétlés minimalizálása

const { shuffle } = require('./draw');
const pairKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);

const PARTNER_WEIGHT = 10;
const OPPONENT_WEIGHT = 3;

// egy forduló: sok véletlen sorsolásból a legkisebb költségű
function dypRound(playerIds, history = [], opts = {}) {
    const attempts = opts.attempts ?? 400;
    const random = opts.random ?? Math.random;

    const partnerCount = new Map();
    const opponentCount = new Map();
    const gamesPlayed = new Map(playerIds.map(p => [p, 0]));
    const inc = (map, key) => map.set(key, (map.get(key) || 0) + 1);

    for (const m of history) {
        inc(partnerCount, pairKey(m.teamA[0], m.teamA[1]));
        inc(partnerCount, pairKey(m.teamB[0], m.teamB[1]));
        for (const a of m.teamA) for (const b of m.teamB) inc(opponentCount, pairKey(a, b));
        for (const p of [...m.teamA, ...m.teamB]) if (gamesPlayed.has(p)) gamesPlayed.set(p, gamesPlayed.get(p) + 1);
    }

    const matchCount = Math.floor(playerIds.length / 4);
    const restCount = playerIds.length - matchCount * 4;

    // pihenők: akik eddig a legtöbbet játszottak
    const byGames = shuffle(playerIds, random).sort((a, b) => gamesPlayed.get(b) - gamesPlayed.get(a));
    const resting = byGames.slice(0, restCount);
    const active = playerIds.filter(p => !resting.includes(p));

    const splitCost = (a, b, c, d) =>
        PARTNER_WEIGHT * ((partnerCount.get(pairKey(a, b)) || 0) + (partnerCount.get(pairKey(c, d)) || 0)) +
        OPPONENT_WEIGHT * [[a, c], [a, d], [b, c], [b, d]].reduce((s, [x, y]) => s + (opponentCount.get(pairKey(x, y)) || 0), 0);

    let best = null;
    for (let attempt = 0; attempt < attempts; attempt++) {
        const order = shuffle(active, random);
        const matches = [];
        let cost = 0;
        for (let g = 0; g < matchCount; g++) {
            const [a, b, c, d] = order.slice(g * 4, g * 4 + 4);
            // a négyes 3 lehetséges felosztásából a legolcsóbb
            const options = [[[a, b], [c, d]], [[a, c], [b, d]], [[a, d], [b, c]]];
            let bestSplit = null;
            let bestSplitCost = Infinity;
            for (const [t1, t2] of options) {
                const cst = splitCost(t1[0], t1[1], t2[0], t2[1]);
                if (cst < bestSplitCost) { bestSplitCost = cst; bestSplit = { teamA: t1, teamB: t2 }; }
            }
            matches.push(bestSplit);
            cost += bestSplitCost;
        }
        if (!best || cost < best.cost) best = { matches, cost };
        if (cost === 0) break;
    }

    return { matches: best ? best.matches : [], resting, cost: best ? best.cost : 0 };
}

// rájátszás párosai: 1. az utolsóval, 2. az utolsó előttivel stb.
function dypPlayoffTeams(rankedPlayerIds) {
    const x = rankedPlayerIds.length;
    const teams = [];
    for (let i = 0; i < x / 2; i++) teams.push([rankedPlayerIds[i], rankedPlayerIds[x - 1 - i]]);
    return teams;
}

module.exports = { dypRound, dypPlayoffTeams };
