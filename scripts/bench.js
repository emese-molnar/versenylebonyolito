// algoritmusok futási ideje és minősége: npm run bench
// eredmény: results/benchmark.json

const os = require('os');
const fs = require('fs');
const path = require('path');
const { buildSingleElimination, buildDoubleElimination } = require('../algorithms/bracket');
const { roundRobin } = require('../algorithms/roundRobin');
const { swissPairing, swissFirstRound, pairKey } = require('../algorithms/swiss');
const { dypRound } = require('../algorithms/monsterDyp');

const WARMUP = Number(process.env.BENCH_WARMUP || 200);
const REPEAT = Number(process.env.BENCH_REPEAT || 1000);
const SIMULATIONS = 20;

// segédfüggvények

// Mulberry32 álvéletlen-generátor (rögzített seed)
function seededRandom(seed) {
    let a = seed >>> 0;
    return function () {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function shuffled(arr, random) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

function stats(samplesMs) {
    const n = samplesMs.length;
    const sorted = [...samplesMs].sort((x, y) => x - y);
    const mean = samplesMs.reduce((s, x) => s + x, 0) / n;
    const sd = n > 1 ? Math.sqrt(samplesMs.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1)) : 0;
    const median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
    return { n, mean, sd, median, min: sorted[0], max: sorted[n - 1] };
}

// futási idő mérése (ms): bemelegítés, majd mért futások
function measure(fn, { warmup = WARMUP, repeat = REPEAT } = {}) {
    let sink = 0; // hogy a JIT ne hagyhassa el a "felesleges" hívást
    for (let i = 0; i < warmup; i++) sink += touch(fn());
    const samples = new Array(repeat);
    for (let i = 0; i < repeat; i++) {
        const t0 = process.hrtime.bigint();
        const r = fn();
        const t1 = process.hrtime.bigint();
        sink += touch(r);
        samples[i] = Number(t1 - t0) / 1e6;
    }
    if (sink === -1) console.log(''); // soha nem teljesül, csak a sink felhasználása
    return stats(samples);
}
const touch = (r) => (Array.isArray(r) ? r.length : r && typeof r === 'object' ? Object.keys(r).length : 0);

const fmt = (x, d = 3) => x.toFixed(d).replace('.', ',');
const fmtStat = (s) => `${fmt(s.mean)} ± ${fmt(s.sd)} (medián ${fmt(s.median)})`;

function environment() {
    const cpus = os.cpus();
    return {
        cpu: cpus[0] ? cpus[0].model.trim() : 'ismeretlen',
        logicalCores: cpus.length,
        memoryGB: Math.round(os.totalmem() / 1024 ** 3),
        os: `${os.type()} ${os.release()} (${os.platform()}, ${os.arch()})`,
        node: process.version,
        v8: process.versions.v8,
        date: new Date().toISOString(),
        warmup: WARMUP,
        repeat: REPEAT,
        simulations: SIMULATIONS
    };
}

// 1) Kieséses ágrajzok (SKO, DKO) és körmérkőzés generálási ideje
function benchBrackets() {
    const rows = [];
    for (const n of [8, 32, 128, 256]) {
        const teams = Array.from({ length: n }, (_, i) => i + 1);
        const sko = buildSingleElimination(teams);
        const dko = buildDoubleElimination(teams);
        rows.push({
            n,
            skoMatches: sko.matches.length,
            skoMs: measure(() => buildSingleElimination(teams)),
            dkoMatches: dko.matches.length,
            dkoMs: measure(() => buildDoubleElimination(teams))
        });
    }
    const rrTeams = Array.from({ length: 50 }, (_, i) => i + 1);
    const rrGames = roundRobin(rrTeams, 1);
    const roundRobinResult = {
        n: 50,
        matches: rrGames.length,
        rounds: new Set(rrGames.map(g => g.round)).size,
        ms: measure(() => roundRobin(rrTeams, 1))
    };
    return { brackets: rows, roundRobin: roundRobinResult };
}

// 2) Svájci rendszer: visszavágók száma és a párosítás ideje szimulált versenyeken
function simulateSwiss(n, rounds, seed, pairingSamples) {
    const random = seededRandom(seed);
    const ids = Array.from({ length: n }, (_, i) => i + 1);
    const points = new Map(ids.map(id => [id, 0]));
    const played = new Set();
    const hadBye = new Set();
    let rematches = 0;

    const playRound = ({ pairs, bye }) => {
        for (const [a, b] of pairs) {
            if (played.has(pairKey(a, b))) rematches++;
            played.add(pairKey(a, b));
            const r = random();
            if (r < 0.45) points.set(a, points.get(a) + 1);
            else if (r < 0.9) points.set(b, points.get(b) + 1);
            else { points.set(a, points.get(a) + 0.5); points.set(b, points.get(b) + 0.5); }
        }
        if (bye !== null && bye !== undefined) { hadBye.add(bye); points.set(bye, points.get(bye) + 1); }
    };

    playRound(swissFirstRound(shuffled(ids, random), false));
    for (let r = 2; r <= rounds; r++) {
        const tiebreak = new Map(ids.map(id => [id, random()]));
        const standings = ids
            .map(id => ({ id, points: points.get(id) }))
            .sort((x, y) => y.points - x.points || tiebreak.get(x.id) - tiebreak.get(y.id));
        // párosítás ideje ugyanarra a bemenetre
        const s = measure(() => swissPairing(standings, played, hadBye), { warmup: 20, repeat: 50 });
        pairingSamples.push(s.mean);
        playRound(swissPairing(standings, played, hadBye));
    }
    return rematches;
}

function benchSwiss() {
    const configs = [[8, 7], [16, 5], [32, 6], [64, 7], [128, 8]];
    return configs.map(([n, rounds]) => {
        const pairingSamples = [];
        let rematches = 0;
        for (let sim = 0; sim < SIMULATIONS; sim++) rematches += simulateSwiss(n, rounds, 1000 + sim, pairingSamples);
        return { n, rounds, rematchesTotal: rematches, pairingMs: stats(pairingSamples) };
    });
}

// 3) Monster-DYP: költségfüggvényes sorsolás vs. egyszerű véletlen sorsolás
function countRepeats(history) {
    const partner = new Map();
    const opponent = new Map();
    const inc = (m, k) => m.set(k, (m.get(k) || 0) + 1);
    for (const m of history) {
        inc(partner, pairKey(m.teamA[0], m.teamA[1]));
        inc(partner, pairKey(m.teamB[0], m.teamB[1]));
        for (const a of m.teamA) for (const b of m.teamB) inc(opponent, pairKey(a, b));
    }
    const repeats = (m) => [...m.values()].reduce((s, c) => s + Math.max(0, c - 1), 0);
    return { partner: repeats(partner), opponent: repeats(opponent) };
}

// összehasonlításként: egyszerű véletlen sorsolás (attempts = 1)
function randomDypRound(players, history, random) {
    return dypRound(players, history, { random, attempts: 1 }).matches;
}

function benchDyp() {
    const configs = [[12, 6], [16, 8], [24, 8], [40, 10]];
    return configs.map(([n, rounds]) => {
        const players = Array.from({ length: n }, (_, i) => i + 1);
        const sum = { random: { partner: 0, opponent: 0 }, cost: { partner: 0, opponent: 0 } };
        const roundMs = [];
        for (let sim = 0; sim < SIMULATIONS; sim++) {
            const rndR = seededRandom(5000 + sim);
            const randHistory = [];
            for (let r = 0; r < rounds; r++) randHistory.push(...randomDypRound(players, randHistory, rndR));

            const rndC = seededRandom(5000 + sim);
            const costHistory = [];
            for (let r = 0; r < rounds; r++) {
                const t0 = process.hrtime.bigint();
                const { matches } = dypRound(players, costHistory, { random: rndC });
                roundMs.push(Number(process.hrtime.bigint() - t0) / 1e6);
                costHistory.push(...matches);
            }
            const a = countRepeats(randHistory);
            const b = countRepeats(costHistory);
            sum.random.partner += a.partner; sum.random.opponent += a.opponent;
            sum.cost.partner += b.partner; sum.cost.opponent += b.opponent;
        }
        const avg = (x) => x / SIMULATIONS;
        return {
            n, rounds,
            random: { partner: avg(sum.random.partner), opponent: avg(sum.random.opponent) },
            cost: { partner: avg(sum.cost.partner), opponent: avg(sum.cost.opponent) },
            roundMs: stats(roundMs)
        };
    });
}

// futtatás és kiírás
function main() {
    const env = environment();
    console.log('Mérési környezet');
    console.log(`  Processzor:        ${env.cpu} (${env.logicalCores} logikai mag)`);
    console.log(`  Memória:           ${env.memoryGB} GB`);
    console.log(`  Operációs rendszer: ${env.os}`);
    console.log(`  Node.js:           ${env.node} (V8 ${env.v8})`);
    console.log(`  Bemelegítő futás:  ${env.warmup}, mért futás: ${env.repeat} mérési pontonként, szimulációk: ${env.simulations}`);
    console.log('  Az idők ezredmásodpercben (ms): átlag ± szórás (medián)\n');

    const { brackets, roundRobin: rr } = benchBrackets();
    console.log('Kieséses ágrajzok generálása');
    for (const r of brackets) {
        console.log(`  N=${String(r.n).padStart(3)}  SKO: ${String(r.skoMatches).padStart(3)} mérkőzés, ${fmtStat(r.skoMs)}   DKO: ${String(r.dkoMatches).padStart(3)} mérkőzés, ${fmtStat(r.dkoMs)}`);
    }
    console.log(`Körmérkőzés N=${rr.n}: ${rr.matches} mérkőzés ${rr.rounds} fordulóban, ${fmtStat(rr.ms)}\n`);

    const swiss = benchSwiss();
    console.log(`Svájci rendszer (${SIMULATIONS} szimuláció konfigurációnként)`);
    for (const s of swiss) {
        console.log(`  N=${String(s.n).padStart(3)}, ${s.rounds} forduló: visszavágók összesen ${s.rematchesTotal}, párosítás ideje ${fmtStat(s.pairingMs)}`);
    }

    const dyp = benchDyp();
    console.log(`\nMonster-DYP (${SIMULATIONS} szimuláció átlaga): partner-/ellenfél-ismétlések`);
    for (const d of dyp) {
        console.log(`  ${d.n} fő, ${d.rounds} forduló: véletlen ${fmt(d.random.partner, 1)} / ${fmt(d.random.opponent, 1)}, költségfüggvényes ${fmt(d.cost.partner, 1)} / ${fmt(d.cost.opponent, 1)}; egy forduló sorsolása ${fmtStat(d.roundMs)}`);
    }

    const outDir = path.join(__dirname, '..', 'results');
    fs.mkdirSync(outDir, { recursive: true });
    const outFile = path.join(outDir, 'benchmark.json');
    fs.writeFileSync(outFile, JSON.stringify({ environment: env, brackets, roundRobin: rr, swiss, dyp }, null, 2));
    console.log(`\nAz eredmények mentve: ${outFile}`);
}

main();
