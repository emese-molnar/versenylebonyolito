// sorsolás: keverés és kiemelés szerinti sorrend

// Fisher–Yates keverés
function shuffle(items, random = Math.random) {
    const arr = [...items];
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

// előbb a kiemeltek, utánuk a többiek véletlen sorrendben
function orderForDraw(teams, random = Math.random) {
    const seeded = teams
        .filter(t => t.seed_position !== null && t.seed_position !== undefined && t.seed_position !== '')
        .sort((a, b) => a.seed_position - b.seed_position);
    const unseeded = shuffle(teams.filter(t => !seeded.includes(t)), random);
    return [...seeded, ...unseeded];
}

module.exports = { shuffle, orderForDraw };
