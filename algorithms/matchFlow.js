// meccsek sorszámozása, honnan jön és hova jut a csapat (megjelenítéshez)

// lejátszási sorrend: fő ág r. fordulója, utána a vigaszág r. fordulója
function timeKey(m) {
    if (m.is_grand_final) return 1000 + m.is_grand_final;
    return m.is_loosers_bracket ? m.round_number + 0.5 : m.round_number;
}

function annotateMatches(matches) {
    const byId = new Map(matches.map(m => [m.match_id, m]));
    const feeders = new Map(); // "matchId#slot" -> [{match, kind}]
    for (const m of matches) {
        for (const [target, slot, kind] of [[m.winner_next_match, m.winner_next_slot, 'winner'], [m.loser_next_match, m.loser_next_slot, 'loser']]) {
            if (!target) continue;
            const k = `${target}#${slot}`;
            if (!feeders.has(k)) feeders.set(k, []);
            feeders.get(k).push({ match: m, kind });
        }
    }

    // végleg üres hely: nincs csapat és nem is érkezhet
    const deadMemo = new Map();
    function slotDead(m, slot) {
        const key = `${m.match_id}#${slot}`;
        if (deadMemo.has(key)) return deadMemo.get(key);
        deadMemo.set(key, false); // körkörösség ellen
        let dead;
        if (slot === 1 ? m.team1_id : m.team2_id) dead = false;
        else {
            const fs = feeders.get(key) || [];
            dead = fs.length === 0 || fs.every(f => !canDeliver(f.match, f.kind));
        }
        deadMemo.set(key, dead);
        return dead;
    }
    // ad-e még csapatot a győztes/vesztes ágon
    function canDeliver(m, kind) {
        if (m.status === 1) return false; // ami lezárult, már leadta (vagy nem volt kit)
        const d1 = slotDead(m, 1), d2 = slotDead(m, 2);
        if (d1 && d2) return false;
        if (kind === 'loser') return !d1 && !d2; // erőnyerős meccsnek nincs vesztese
        return true;
    }
    const isReal = (m) => {
        if (m.status === 1) return !!(m.team1_id && m.team2_id);
        return !slotDead(m, 1) && !slotDead(m, 2);
    };

    // sorszámozás
    const numbered = matches.filter(isReal).sort((a, b) =>
        a.stage - b.stage || timeKey(a) - timeKey(b) || (a.group_number || 0) - (b.group_number || 0) ||
        a.bracket_position - b.bracket_position || a.match_id - b.match_id);
    const numberOf = new Map(numbered.map((m, i) => [m.match_id, i + 1]));

    // honnan érkezik a csapat
    function source(m, slot, depth = 0) {
        if (depth > 20) return null;
        if (slot === 1 ? m.team1_id : m.team2_id) return null;
        if (slotDead(m, slot)) return { bye: true };
        const f = (feeders.get(`${m.match_id}#${slot}`) || []).find(x => canDeliver(x.match, x.kind));
        if (!f) return null;
        if (numberOf.has(f.match.match_id)) return { kind: f.kind, match_no: numberOf.get(f.match.match_id) };
        // erőnyerős forrás: annak élő helyéről jön
        const live = slotDead(f.match, 1) ? 2 : 1;
        return source(f.match, live, depth + 1);
    }

    // hova jut tovább (erőnyerősöket átugorva)
    function destination(targetId, depth = 0) {
        if (!targetId || depth > 20) return null;
        const t = byId.get(targetId);
        if (!t) return null;
        if (numberOf.has(t.match_id)) return numberOf.get(t.match_id);
        return destination(t.winner_next_match, depth + 1);
    }

    const result = new Map();
    for (const m of matches) {
        result.set(m.match_id, {
            match_no: numberOf.get(m.match_id) ?? null,
            source1: source(m, 1),
            source2: source(m, 2),
            winner_to: destination(m.winner_next_match),
            loser_to: destination(m.loser_next_match)
        });
    }
    return result;
}

module.exports = { annotateMatches };
