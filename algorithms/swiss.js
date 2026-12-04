// svájci párosítás (holland rendszer alapelvei, visszalépéses keresés)

const pairKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);

// standings: állás (erősebb elöl), playedPairs: lejátszott párok, hadBye: kapott már erőnyerőt
function swissPairing(standings, playedPairs, hadBye = new Set()) {
    const list = standings.map(s => s.id);
    let bye = null;

    if (list.length % 2 === 1) {
        // alulról az első, aki még nem kapott erőnyerőt
        for (let i = list.length - 1; i >= 0; i--) {
            if (!hadBye.has(list[i])) { bye = list[i]; break; }
        }
        if (bye === null) bye = list[list.length - 1];
        list.splice(list.indexOf(bye), 1);
    }

    let steps = 0;
    const LIMIT = 200000; // túl hosszú keresés ellen

    function solve(remaining) {
        if (remaining.length === 0) return [];
        if (++steps > LIMIT) return null; // lépésszám-korlát
        const [a, ...rest] = remaining; // a legerősebb szabad játékos
        for (let j = 0; j < rest.length; j++) {
            const b = rest[j];
            if (playedPairs.has(pairKey(a, b))) continue; // már játszottak
            const sub = solve(rest.filter((_, idx) => idx !== j));
            if (sub) return [[a, b], ...sub];
        }
        return null; // zsákutca: visszalépés
    }

    let pairs = solve(list);
    let rematches = 0;

    if (!pairs) {
        // ha nincs ismétlés nélküli párosítás: mohó, ismétléssel
        pairs = [];
        const left = [...list];
        while (left.length >= 2) {
            const a = left.shift();
            let idx = left.findIndex(b => !playedPairs.has(pairKey(a, b)));
            if (idx === -1) { idx = 0; rematches++; }
            pairs.push([a, left.splice(idx, 1)[0]]);
        }
    }

    return { pairs, bye, rematches };
}

// első forduló: kiemeléskor felső fél az alsó ellen, egyébként sorsolt sorrend
function swissFirstRound(orderedIds, seeded) {
    const ids = [...orderedIds];
    let bye = null;
    if (ids.length % 2 === 1) bye = ids.pop();
    const pairs = [];
    if (seeded) {
        const half = ids.length / 2;
        for (let i = 0; i < half; i++) pairs.push([ids[i], ids[i + half]]);
    } else {
        for (let i = 0; i < ids.length; i += 2) pairs.push([ids[i], ids[i + 1]]);
    }
    return { pairs, bye };
}

module.exports = { swissPairing, swissFirstRound, pairKey };
