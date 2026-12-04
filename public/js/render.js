// megjelenítés: ágrajz, fordulók, tabellák, végeredmény
(function () {
    const { esc } = window.VL;
    const selectedRound = {}; // stage -> kiválasztott forduló (újrarajzoláskor megmarad)
    const selectedGroup = {};
    const knownLatest = {}; // stage -> eddig ismert utolsó forduló

    function winnerSide(m) {
        if (m.status !== 1) return 0;
        if (m.team1_id && !m.team2_id) return 1;
        if (m.team2_id && !m.team1_id) return 2;
        if (m.score1 === null || m.score1 === m.score2) return 0;
        return m.score1 > m.score2 ? 1 : 2;
    }

    function sideHtml(m, side) {
        const id = side === 1 ? m.team1_id : m.team2_id;
        const name = side === 1 ? m.team1_name : m.team2_name;
        const score = side === 1 ? m.score1 : m.score2;
        const w = winnerSide(m);
        let cls = '';
        let label;
        if (id) {
            label = esc(name);
            if (w === side) cls = 'won';
            else if (w) cls = 'lost';
        } else {
            // még üres hely: honnan érkezik majd a csapat
            const src = side === 1 ? m.source1 : m.source2;
            if (m.status === 1 || (src && src.bye)) label = 'Erőnyerő';
            else if (src && src.match_no) label = `${src.match_no}. meccs ${src.kind === 'loser' ? 'vesztese' : 'győztese'}`;
            else label = 'Még nem ismert';
            cls = 'tbd';
        }
        const sideName = side === 1 ? 'piros oldal' : 'kék oldal';
        return `<div class="side s${side} ${cls}">
            <span class="rod" aria-hidden="true"></span>
            <span class="name"><span class="visually-hidden">${sideName}: </span>${label}</span>
            <span class="score">${score ?? ''}</span>
        </div>`;
    }

    function matchHtml(m, opts = {}) {
        const ready = m.status === 0 && m.team1_id && m.team2_id;
        const canClick = opts.editable && m.team1_id && m.team2_id;
        const tag = opts.tag || (ready && opts.editable ? 'Lejátszandó' : '');
        // fejléc: sorszám és a továbbjutás iránya
        const dest = [];
        if (m.winner_to) dest.push(`Győztes: ${m.winner_to}. meccs`);
        if (m.loser_to) dest.push(`vesztes: ${m.loser_to}. meccs`);
        const head = (m.match_no || tag) ? `<div class="mhead">
                <span class="mno">${m.match_no ? `${m.match_no}. meccs` : ''}</span>
                ${dest.length ? `<span class="mdest">${dest.join(', ')}</span>` : ''}
                ${tag ? `<span class="tag">${esc(tag)}</span>` : ''}
            </div>` : '';
        const isBye = m.is_bye || (!m.match_no && m.status === 0 && (m.source1?.bye || m.source2?.bye));
        const cls = `match ${m.status === 0 ? 'pending' : 'done'} ${ready ? 'ready' : ''} ${isBye ? 'bye' : ''}`;
        const inner = `${head}${sideHtml(m, 1)}${sideHtml(m, 2)}`;
        if (canClick) {
            return `<button type="button" class="${cls}" data-match-id="${m.match_id}" aria-label="${m.match_no ? m.match_no + '. meccs, ' : ''}eredmény rögzítése: ${esc(m.team1_name)} – ${esc(m.team2_name)}">${inner}</button>`;
        }
        return `<div class="${cls}">${inner}</div>`;
    }

    // ágrajz-vonalak (SVG)
    function drawConnectors(tree) {
        tree.querySelector(':scope > svg.b-lines')?.remove();
        const edges = (tree.dataset.edges || '').split(',').filter(Boolean).map(e => e.split('-'));
        if (edges.length === 0 || tree.offsetParent === null) return;
        const box = tree.getBoundingClientRect();
        const cardOf = (id) => tree.querySelector(`.b-cell[data-mid="${id}"] .match`);
        const NS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('class', 'b-lines');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('width', tree.scrollWidth);
        svg.setAttribute('height', tree.scrollHeight);
        for (const [from, to] of edges) {
            const a = cardOf(from), b = cardOf(to);
            if (!a || !b) continue;
            const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
            const x1 = ra.right - box.left, y1 = ra.top + ra.height / 2 - box.top;
            const x2 = rb.left - box.left, y2 = rb.top + rb.height / 2 - box.top;
            const xm = x1 + (x2 - x1) / 2;
            const path = document.createElementNS(NS, 'path');
            path.setAttribute('d', `M${x1} ${y1} H${xm} V${y2} H${x2}`);
            if (a.classList.contains('done')) path.setAttribute('class', 'played');
            svg.appendChild(path);
        }
        tree.prepend(svg);
    }
    let lineTimer = null;
    function redrawAll() {
        cancelAnimationFrame(lineTimer);
        lineTimer = requestAnimationFrame(() => {
            document.querySelectorAll('.bracket-tree[data-edges]').forEach(drawConnectors);
            // ha az ágrajz nem fér ki, jelezzük, hogy oldalra görgethető
            document.querySelectorAll('.bracket-wrap').forEach(w => {
                const more = w.scrollWidth > w.clientWidth + 4;
                w.classList.toggle('scrollable', more);
                const hint = w.previousElementSibling?.classList.contains('scroll-hint') ? w.previousElementSibling : null;
                if (more && !hint) w.insertAdjacentHTML('beforebegin', '<p class="scroll-hint small muted">Görgesd oldalra a további fordulókhoz →</p>');
                if (!more && hint) hint.remove();
            });
        });
    }
    if (typeof MutationObserver !== 'undefined') {
        new MutationObserver((list) => {
            if (list.some(r => [...r.addedNodes].some(n => n.nodeType === 1 && !(n instanceof SVGElement) && (n.matches?.('.bracket-tree, .bracket-wrap') || n.querySelector?.('.bracket-tree'))))) redrawAll();
        }).observe(document.documentElement, { childList: true, subtree: true });
        window.addEventListener('resize', redrawAll);
        window.addEventListener('load', redrawAll);
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(redrawAll);
    }

    // ágrajz
    function roundName(r, total) {
        const fromEnd = total - r;
        if (fromEnd === 0) return 'Döntő';
        if (fromEnd === 1) return 'Elődöntő';
        if (fromEnd === 2) return 'Negyeddöntő';
        if (fromEnd === 3) return 'Nyolcaddöntő';
        return `${r}. forduló`;
    }

    // fa-elrendezés: minden meccs az elődei közé, középre kerül
    function treeColumns(section, nameFn, opts) {
        const visible = (m) => !!m.match_no;
        const inSection = new Map(section.map(m => [m.match_id, m]));
        // ágon belüli bemenetek, helysorrendben (1. hely felül)
        const feeders = new Map();
        for (const m of section) {
            if (!m.winner_next_match || !inSection.has(m.winner_next_match)) continue;
            if (!feeders.has(m.winner_next_match)) feeders.set(m.winner_next_match, []);
            feeders.get(m.winner_next_match).push(m);
        }
        for (const list of feeders.values()) list.sort((a, b) => (a.winner_next_slot || 0) - (b.winner_next_slot || 0));

        const visibleFeeders = (m) => (feeders.get(m.match_id) || []).flatMap(f => (visible(f) ? [f] : visibleFeeders(f)));
        const y = new Map();
        let nextLeaf = 0;
        function layout(m) {
            if (y.has(m.match_id)) return y.get(m.match_id); // már elhelyezett meccs
            const vf = visibleFeeders(m); // látható elődök (erőnyerős meccseken át)
            const pos = vf.length === 0 ? nextLeaf++ : vf.reduce((s, f) => s + layout(f), 0) / vf.length; // első meccs: következő szabad sor, egyébként az elődök átlaga
            y.set(m.match_id, pos);
            return pos;
        }
        // gyökerek: az ág utolsó meccsei (a győztes kilép az ágból)
        const roots = section.filter(m => !m.winner_next_match || !inSection.has(m.winner_next_match))
            .sort((a, b) => a.bracket_position - b.bracket_position);
        const start = roots.flatMap(r => (visible(r) ? [r] : visibleFeeders(r)));
        start.forEach(layout);

        const shown = section.filter(m => visible(m) && y.has(m.match_id));
        const rounds = [...new Set(shown.map(m => m.round_number))].sort((a, b) => a - b);
        const SUB = 4; // egy meccs SUB = 4 sort foglal, így a negyedes eltolás is pontos
        const maxRow = Math.max(0, ...shown.map(m => Math.round(y.get(m.match_id) * SUB))) + SUB;

        const headers = rounds.map((r, i) => `<h4 class="b-head" style="grid-column:${i + 1}">${esc(nameFn(r, i))}</h4>`).join('');
        const cards = shown.map(m => {
            const col = rounds.indexOf(m.round_number) + 1;
            const row = 2 + Math.round(y.get(m.match_id) * SUB);
            return `<div class="b-cell" data-mid="${m.match_id}" style="grid-column:${col};grid-row:${row} / span ${SUB}">${matchHtml(m, opts)}</div>`;
        }).join('');
        // összekötő vonalak
        const shownIds = new Set(shown.map(m => m.match_id));
        const edges = shown.flatMap(m => visibleFeeders(m).filter(f => shownIds.has(f.match_id)).map(f => `${f.match_id}-${m.match_id}`));
        return `<div class="bracket-wrap"><div class="bracket-tree" data-edges="${edges.join(',')}" style="grid-template-columns:repeat(${rounds.length}, var(--col-w));grid-template-rows:auto repeat(${maxRow}, minmax(30px, auto))">${headers}${cards}</div></div>`;
    }

    function renderBracket(stage, opts = {}) {
        // csak a sorszámozott meccsek látszanak
        const all = stage.matches.filter(m => m.match_no);
        let html = '';
        if (stage.champion) {
            html += `<div class="champion"><span class="trophy" aria-hidden="true">1</span>
                <div><span class="small">Győztes</span><strong>${esc(stage.champion.name)}</strong></div></div>`;
        }
        if (stage.bracket === 'DKO') {
            const wb = stage.matches.filter(m => !m.is_loosers_bracket && !m.is_grand_final);
            const lb = stage.matches.filter(m => m.is_loosers_bracket);
            const finals = all.filter(m => m.is_grand_final);
            const wbTotal = Math.max(...stage.matches.filter(m => !m.is_loosers_bracket && !m.is_grand_final).map(m => m.round_number));
            html += `<div class="bracket-section"><h3>Fő ág</h3>${treeColumns(wb, r => (r === wbTotal ? 'Fő ági döntő' : `${r}. forduló`), opts)}</div>`;
            if (lb.some(m => m.match_no)) {
                const lbRounds = [...new Set(lb.filter(m => m.match_no).map(m => m.round_number))].sort((a, b) => a - b);
                const lbLast = lbRounds[lbRounds.length - 1];
                html += `<div class="bracket-section bracket-lb"><h3>Vigaszág</h3>
                    <p class="small muted" style="margin:-4px 0 10px">Ide kerülnek a fő ág vesztesei; aki itt is kikap, kiesik. A vigaszág győztese a nagydöntőbe jut.</p>
                    ${treeColumns(lb, (r, idx) => (r === lbLast ? 'Vigaszági döntő' : `V${idx + 1}. forduló`), opts)}</div>`;
            }
            html += `<div class="bracket-section"><h3>Nagydöntő</h3><div class="match-list">${finals.map(m =>
                matchHtml(m, { ...opts, tag: m.is_grand_final === 2 ? 'Újrajátszott döntő' : undefined })).join('')}</div>
                <p class="small muted" style="margin-top:8px">A piros oldalon a fő ág, a kéken a vigaszág győztese áll. Ha a vigaszágról érkező nyer, újrajátszott döntő következik.</p></div>`;
        } else {
            const total = Math.max(...stage.matches.map(m => m.round_number));
            html += treeColumns(stage.matches, r => roundName(r, total), opts);
        }
        return html;
    }

    // fordulók
    function roundPills(stageKey, rounds, current) {
        return `<div class="pills" role="group" aria-label="Fordulók">${rounds.map(r =>
            `<button type="button" data-round="${r}" data-stage-key="${stageKey}" aria-pressed="${r === current}">${r}. forduló</button>`).join('')}</div>`;
    }

    function defaultRound(matches) {
        const rounds = [...new Set(matches.map(m => m.round_number))].sort((a, b) => a - b);
        const open = rounds.find(r => matches.some(m => m.round_number === r && m.status === 0));
        return open ?? rounds[rounds.length - 1];
    }

    function renderRounds(stage, opts = {}) {
        const key = `s${stage.stage}`;
        const rounds = [...new Set(stage.matches.map(m => m.round_number))].sort((a, b) => a - b);
        const latest = rounds[rounds.length - 1];
        // új fordulónál automatikusan arra ugrik
        if (knownLatest[key] !== undefined && latest > knownLatest[key] && selectedRound[key] === knownLatest[key]) {
            selectedRound[key] = latest;
        }
        knownLatest[key] = latest;
        if (!rounds.includes(selectedRound[key])) selectedRound[key] = defaultRound(stage.matches);
        const r = selectedRound[key];
        const ms = stage.matches.filter(m => m.round_number === r).sort((a, b) => a.bracket_position - b.bracket_position);
        return roundPills(key, rounds, r) + `<div class="match-list">${ms.map(m => matchHtml(m, { ...opts, tag: m.is_bye ? 'Erőnyerő' : undefined })).join('')}</div>`;
    }

    // tabella
    function renderTable(rows, opts = {}) {
        if (!rows || rows.length === 0) return '<p class="muted">Még nincs lejátszott mérkőzés.</p>';
        const bh = rows.length && 'buchholz' in rows[0];
        return `<div class="table-wrap"><table class="standings">
            <thead><tr><th scope="col">#</th><th scope="col">${opts.individual ? 'Játékos' : 'Csapat'}</th>
            <th scope="col" title="Lejátszott">M</th><th scope="col" title="Győzelem">GY</th>
            <th scope="col" class="opt" title="Döntetlen">D</th><th scope="col" title="Vereség">V</th>
            <th scope="col" class="opt" title="Szerzett : kapott">Pont-arány</th><th scope="col" title="Különbség">Kül.</th>
            ${bh ? '<th scope="col" class="opt" title="Buchholz: az ellenfelek pontjainak összege">BH</th>' : ''}
            <th scope="col" title="Pontszám">P</th></tr></thead>
            <tbody>${rows.map((r, i) => `<tr class="${opts.qualify && i < opts.qualify ? 'qualify' : ''}">
                <td>${r.rank}</td><td>${esc(r.name)}${r.byes ? ` <span class="small muted">(${r.byes} erőnyerő)</span>` : ''}</td>
                <td>${r.played}</td><td>${r.won}</td><td class="opt">${r.drawn}</td><td>${r.lost}</td>
                <td class="opt">${r.scored}:${r.conceded}</td><td>${r.diff > 0 ? '+' : ''}${r.diff}</td>
                ${bh ? `<td class="opt">${r.buchholz}</td>` : ''}
                <td class="pts">${r.points}</td></tr>`).join('')}</tbody></table></div>`;
    }

    function renderGroups(stage, opts = {}, t) {
        const key = `g${stage.stage}`;
        const groups = stage.groups.map(g => g.group_number);
        if (!groups.includes(selectedGroup[key])) selectedGroup[key] = groups[0];
        const g = selectedGroup[key];
        const group = stage.groups.find(x => x.group_number === g);
        const letter = (n) => String.fromCharCode(64 + n);
        const ms = stage.matches.filter(m => m.group_number === g);
        const rounds = [...new Set(ms.map(m => m.round_number))].sort((a, b) => a - b);
        return `<div class="pills" role="group" aria-label="Csoportok">${groups.map(n =>
                `<button type="button" data-group="${n}" data-stage-key="${key}" aria-pressed="${n === g}">${letter(n)} csoport</button>`).join('')}</div>
            <div class="panel"><h3 style="margin-bottom:8px">${letter(g)} csoport tabellája</h3>
                ${renderTable(group.table, { qualify: t.advance_count })}
                <p class="small muted" style="margin:8px 0 0">Zöld jelölés: továbbjutó hely (${t.advance_count} csapat csoportonként).</p></div>
            ${rounds.map(r => `<h4 class="round-title">${r}. forduló</h4><div class="match-list">${ms.filter(m => m.round_number === r).map(m => matchHtml(m, opts)).join('')}</div>`).join('')}`;
    }

    function renderStageMatches(stage, opts, t) {
        if (stage.type === 'bracket') return renderBracket(stage, opts);
        if (stage.type === 'groups') return renderGroups(stage, opts, t);
        return renderRounds(stage, opts);
    }

    // végeredmény
    function renderFinal(rows) {
        if (!rows || rows.length === 0) return '';
        const at = (p) => rows.filter(r => r.place === p).map(r => esc(r.name)).join('<br>');
        const podium = [1, 2, 3].map(p => {
            const names = at(p);
            return names ? `<div class="p${p}"><b>${p}.</b>${names}</div>` : `<div class="p${p}"></div>`;
        }).join('');
        return `<section class="panel"><h2 style="margin-bottom:12px">Végeredmény</h2>
            <div class="podium">${podium}</div>
            <ol class="results-list">${rows.map(r => `<li><span class="place">${r.place}.</span><span>${esc(r.name)}${r.team_name ? ` <span class="small muted">(${esc(r.team_name)})</span>` : ''}</span></li>`).join('')}</ol></section>`;
    }

    // forduló- és csoportválasztó gombok
    function bindPills(container, rerender) {
        container.addEventListener('click', (e) => {
            const b = e.target.closest('button[data-stage-key]');
            if (!b) return;
            if (b.dataset.round) selectedRound[b.dataset.stageKey] = Number(b.dataset.round);
            if (b.dataset.group) selectedGroup[b.dataset.stageKey] = Number(b.dataset.group);
            rerender();
        });
    }

    // a megadott szakasz fordulóválasztóját a legújabb fordulóra állítja
    function showLatestRound(stageNumber) { delete selectedRound[`s${stageNumber}`]; }

    window.VLRender = { showLatestRound, matchHtml, renderStageMatches, renderTable, renderFinal, bindPills, winnerSide };
})();
