// körmérkőzés kör-módszerrel (circle method)

// legs: 1 = egykörös, 2 = kétkörös
function roundRobin(teams, legs = 1) {
    const participants = [...teams];
    if (participants.length < 2) return [];
    if (participants.length % 2 !== 0) participants.push(null);

    const n = participants.length;
    const roundsPerLeg = n - 1;
    const result = [];

    for (let leg = 0; leg < legs; leg++) {
        const ring = [...participants];
        for (let r = 0; r < roundsPerLeg; r++) {
            for (let i = 0; i < n / 2; i++) {
                let home = ring[i];
                let away = ring[n - 1 - i];
                if (home === null || away === null) continue;
                // pályaválasztás váltogatása
                if ((i === 0 && r % 2 === 1) !== (leg === 1)) [home, away] = [away, home];
                result.push({ round: leg * roundsPerLeg + r + 1, team1: home, team2: away });
            }
            // forgatás, az első helyben marad
            ring.splice(1, 0, ring.pop());
        }
    }
    return result;
}

module.exports = { roundRobin };
