// SKO és DKO ágrajz felépítése: meccsek és továbbjutási élek

function nextPowerOfTwo(n) {
    let p = 1;
    while (p < n) p *= 2;
    return p;
}

// kiemelési sorrend, pl. 8-ra: [1,8,4,5,2,7,3,6]
function seedOrder(size) {
    let order = [1];
    while (order.length < size) {
        const n = order.length * 2;
        order = order.flatMap(s => [s, n + 1 - s]);
    }
    return order;
}

// résztvevők az 1. forduló helyeire; két erőnyerős csapat párját az 1. fordulóba tesszük
function placeIntoSlots(orderedTeams, size) {
    const slots = seedOrder(size).map(seed => orderedTeams[seed - 1] ?? null);
    for (let i = 0; i + 3 < size; i += 4) {
        const [a, b, c, d] = slots.slice(i, i + 4);
        const firstIsBye = (a === null) !== (b === null);
        const secondIsBye = (c === null) !== (d === null);
        if (firstIsBye && secondIsBye) {
            slots.splice(i, 4, a ?? b, c ?? d, null, null);
        }
    }
    return slots;
}

// egyenes kiesés (SKO), N - 1 meccs
function buildSingleElimination(orderedTeams) {
    const n = orderedTeams.length;
    const size = nextPowerOfTwo(Math.max(n, 2));
    const k = Math.log2(size);
    const slots = placeIntoSlots(orderedTeams, size);
    const matches = [];

    for (let r = 1; r <= k; r++) {
        const count = size / 2 ** r;
        for (let i = 0; i < count; i++) {
            matches.push({
                key: `W${r}-${i}`,
                round: r,
                position: i,
                loosers: false,
                grandFinal: 0,
                team1: r === 1 ? slots[2 * i] : null,
                team2: r === 1 ? slots[2 * i + 1] : null,
                winnerNext: r < k ? { key: `W${r + 1}-${Math.floor(i / 2)}`, slot: (i % 2) + 1 } : null,
                loserNext: null
            });
        }
    }
    return { size, rounds: k, byes: size - n, matches };
}

// kétvereséges kiesés (DKO): fő ág, vigaszág, nagydöntő
function buildDoubleElimination(orderedTeams) {
    const n = orderedTeams.length;
    const size = nextPowerOfTwo(Math.max(n, 4));
    const k = Math.log2(size);                // fő ág fordulói
    const lbRounds = 2 * (k - 1);             // vigaszág fordulói
    const slots = placeIntoSlots(orderedTeams, size);
    const matches = [];

    // fő ág
    for (let r = 1; r <= k; r++) {
        const count = size / 2 ** r;
        for (let i = 0; i < count; i++) {
            matches.push({
                key: `W${r}-${i}`,
                round: r,
                position: i,
                loosers: false,
                grandFinal: 0,
                team1: r === 1 ? slots[2 * i] : null,
                team2: r === 1 ? slots[2 * i + 1] : null,
                // fő ág: az r. forduló i. meccsének győztese a következő forduló
                // floor(i/2). meccsére jut, páros i esetén az 1., páratlannál a 2. helyre
                winnerNext: r < k
                    ? { key: `W${r + 1}-${Math.floor(i / 2)}`, slot: (i % 2) + 1 }
                    : { key: 'GF', slot: 1 }, // fő ági döntő győztese: nagydöntő 1. hely
                loserNext: null // lent töltjük ki
            });
        }
    }
    const byKey = Object.fromEntries(matches.map(m => [m.key, m]));

    // vigaszág
    let prevCount = 0;
    for (let r = 1; r <= lbRounds; r++) {
        let count;
        if (r === 1) count = size / 4;
        else if (r % 2 === 0) count = prevCount;        // "lehulló" forduló: fő ági vesztesek érkeznek
        else count = prevCount / 2;                     // vigaszági győztesek egymás ellen

        for (let j = 0; j < count; j++) {
            let winnerNext;
            if (r === lbRounds) winnerNext = { key: 'GF', slot: 2 };
            else if (r % 2 === 1) winnerNext = { key: `L${r + 1}-${j}`, slot: 1 };
            else winnerNext = { key: `L${r + 1}-${Math.floor(j / 2)}`, slot: (j % 2) + 1 };

            matches.push({
                key: `L${r}-${j}`,
                round: r,
                position: j,
                loosers: true,
                grandFinal: 0,
                team1: null,
                team2: null,
                winnerNext,
                loserNext: null
            });
        }

        // fő ági vesztesek bekötése
        if (r === 1) {
            // 1. forduló: előbb a valódi meccsek vesztesei, az erőnyerősek a végére
            const wb1 = Array.from({ length: size / 2 }, (_, i) => i);
            const isReal = (i) => !!(byKey[`W1-${i}`].team1 && byKey[`W1-${i}`].team2);
            const order = [...wb1.filter(isReal), ...wb1.filter(i => !isReal(i))];
            // egyenletes elosztás bitfordítással (0, 2, 1, 3, ...)
            const bits = Math.log2(count);
            const spread = Array.from({ length: count }, (_, i) =>
                bits === 0 ? 0 : parseInt(i.toString(2).padStart(bits, '0').split('').reverse().join(''), 2));
            order.forEach((wbIndex, k) => {
                byKey[`W1-${wbIndex}`].loserNext = { key: `L1-${spread[Math.floor(k / 2)]}`, slot: (k % 2) + 1 };
            });
        } else if (r % 2 === 0) {
            const q = r / 2 + 1; // a fő ág q. fordulójának vesztesei
            for (let i = 0; i < count; i++) {
                // minden második lehulló fordulóban fordított sorrend:
                // így két játékos nem találkozik túl korán újra
                const target = q % 2 === 0 ? count - 1 - i : i;
                byKey[`W${q}-${i}`].loserNext = { key: `L${r}-${target}`, slot: 2 };
            }
        }
        prevCount = count;
    }

    matches.push({
        key: 'GF',
        round: k + 1,
        position: 0,
        loosers: false,
        grandFinal: 1,
        team1: null,
        team2: null,
        winnerNext: null,
        loserNext: null
    });

    return { size, rounds: k, lbRounds, byes: size - n, matches };
}

module.exports = { nextPowerOfTwo, seedOrder, placeIntoSlots, buildSingleElimination, buildDoubleElimination };
