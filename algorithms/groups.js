// csoportbeosztás és keresztbe sorsolás a rájátszáshoz

const { seedOrder, nextPowerOfTwo } = require('./bracket');

// kígyó-beosztás, hogy a kiemeltek egyenletesen oszoljanak el
function assignGroups(orderedTeams, groupCount) {
    const groups = Array.from({ length: groupCount }, () => []);
    orderedTeams.forEach((team, i) => {
        const row = Math.floor(i / groupCount);
        const col = i % groupCount;
        const g = row % 2 === 0 ? col : groupCount - 1 - col;
        groups[g].push(team);
    });
    return groups;
}

// rájátszás kiemelési sorrendje: csoportelsők, aztán másodikok stb.
// azonos csoportbeliek ne kerüljenek össze az 1. fordulóban
function crossSeed(groupRankings, perGroup) {
    const order = [];
    for (let place = 1; place <= perGroup; place++) {
        groupRankings.forEach((ranking, g) => {
            if (ranking[place - 1]) order.push({ id: ranking[place - 1].id, group: g, place });
        });
    }

    const size = nextPowerOfTwo(order.length);
    const seeds = seedOrder(size);
    // első forduló párjai seed-sorszám (0-tól) szerint
    const pairs = [];
    for (let i = 0; i < size; i += 2) pairs.push([seeds[i] - 1, seeds[i + 1] - 1]);

    const conflict = ([a, b]) => order[a] && order[b] && order[a].group === order[b].group;

    for (let guard = 0; guard < 50; guard++) {
        const bad = pairs.find(conflict);
        if (!bad) break;
        let fixed = false;
        // a gyengébb tagot cseréljük
        const weakA = Math.max(bad[0], bad[1]);
        for (const other of pairs) {
            if (other === bad) continue;
            const weakB = Math.max(other[0], other[1]);
            if (!order[weakB] || order[weakB].place !== order[weakA].place) continue;
            [order[weakA], order[weakB]] = [order[weakB], order[weakA]];
            if (!conflict(bad) && !conflict(other)) { fixed = true; break; }
            [order[weakA], order[weakB]] = [order[weakB], order[weakA]]; // vissza
        }
        if (!fixed) break; // nem oldható fel (pl. csak egy csoport van)
    }
    return order;
}

module.exports = { assignGroups, crossSeed };
