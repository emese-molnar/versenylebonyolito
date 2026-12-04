// verseny létrehozó/szerkesztő űrlap
(function () {
    const { API, esc, formData } = window.VL;

    const FORMAT_HELP = {
        1: 'Egy vereség után kiesik a résztvevő. N résztvevőhöz N−1 meccs kell.',
        2: 'Két vereség után esik ki a résztvevő: fő ág és vigaszág. Kb. 2N meccs.',
        3: 'Egyéni nevezés; fordulónként új, sorsolt párosok játszanak 2v2-ben. A legjobbak fix párosként rájátszásba juthatnak.',
        4: 'Mindenki mindenkivel játszik. N résztvevőnél N(N−1)/2 meccs.',
        5: 'Előre megadott számú forduló; mindig a hasonló pontszámúak játszanak egymással, ismétlés nélkül.',
        6: 'Körmérkőzéses csoportok, majd a csoportok legjobbjai kieséses ágrajzon döntik el a győzelmet.'
    };

    // mai dátum, korábbi nem választható
    function today() {
        const d = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    }

    function html(t = {}) {
        const v = (k, d = '') => esc(t[k] ?? d);
        return `
        <label class="field"><span>Verseny neve</span>
            <input name="name" required maxlength="100" value="${v('name')}" placeholder="Pl. Csütörtöki csocsókupa"></label>
        <label class="field"><span>Lebonyolítási forma</span>
            <select name="format_id" data-format></select>
            <small data-format-help></small></label>
        <div class="row">
            <label class="field"><span>Sportág</span><input name="sport" maxlength="50" value="${v('sport')}" placeholder="Pl. csocsó, darts"></label>
            <label class="field"><span>Dátum</span><input type="date" name="event_date" min="${today()}" value="${v('event_date')}"></label>
        </div>
        <label class="field"><span>Leírás <span class="muted">(nem kötelező)</span></span>
            <textarea name="description" maxlength="500" placeholder="Helyszín, nevezési díj, kezdés...">${v('description')}</textarea></label>

        <fieldset data-for="3 4 5 6">
            <legend>Forduló- és csoportbeállítások</legend>
            <label class="field" data-for="4 6"><span>Körök száma</span>
                <select name="rounds_count_rr"><option value="1">Egykörös</option><option value="2">Kétkörös (oda-vissza)</option></select></label>
            <label class="field" data-for="3"><span>Fordulók</span>
                <select name="rounds_mode">
                    <option value="fixed">Előre megadott számú forduló</option>
                    <option value="open" ${t.format_id === 3 && t.rounds_count === null ? 'selected' : ''}>Szabadon: addig sorsolok új fordulót, amíg le nem zárom</option>
                </select></label>
            <label class="field" data-for="3 5" data-rounds-count><span>Fordulók száma</span>
                <input type="number" name="rounds_count" min="1" max="30" inputmode="numeric" value="${v('rounds_count', 5)}"></label>
            <div class="row" data-for="6">
                <label class="field"><span>Csoportok száma</span><input type="number" name="group_count" min="1" max="16" inputmode="numeric" value="${v('group_count', 2)}"></label>
                <label class="field"><span>Továbbjutó csoportonként</span><input type="number" name="advance_count_groups" min="1" max="8" inputmode="numeric" value="${v('advance_count', 2)}"></label>
            </div>
            <label class="field" data-for="3 6"><span>Rájátszás</span>
                <select name="playoff_format_id"></select></label>
            <label class="field" data-for="3" data-playoff-only><span>Rájátszásba jutó játékosok</span>
                <input type="number" name="advance_count_dyp" min="4" max="64" step="2" inputmode="numeric" value="${v('advance_count', 8)}">
                <small>Páros szám. A rangsor 1. helyezettje az utolsó továbbjutóval kerül párba, a 2. az utolsó előttivel, és így tovább.</small></label>
        </fieldset>

        <fieldset>
            <legend>Pontozás</legend>
            <label class="field"><span>Hány nyert szettig tart egy meccs?</span>
                <input type="number" name="sets_to_win" min="1" max="9" inputmode="numeric" value="${v('sets_to_win')}" placeholder="Üresen hagyva bármilyen eredmény rögzíthető">
                <small>Pl. 2 = két nyert szettig (2:0 vagy 2:1). Ha üres, az eredmény lehet gólszám vagy pontszám is.</small></label>
            <div data-for="3 4 5 6">
                <div class="row row-3">
                    <label class="field"><span>Győzelem</span><input type="number" name="points_win" min="0" max="10" inputmode="numeric" value="${v('points_win', 3)}"></label>
                    <label class="field"><span>Döntetlen</span><input type="number" name="points_draw" min="0" max="10" inputmode="numeric" value="${v('points_draw', 1)}"></label>
                    <label class="field"><span>Vereség</span><input type="number" name="points_loss" min="0" max="10" inputmode="numeric" value="${v('points_loss', 0)}"></label>
                </div>
                <label class="check"><input type="checkbox" name="allow_draw" ${t.allow_draw ? 'checked' : ''}> Döntetlen eredmény engedélyezése</label>
            </div>
        </fieldset>`;
    }

    // mezők kirajzolása a tárolóba
    async function mount(form, t = null) {
        form.innerHTML = html(t || {});
        const formats = await API.get('/formats');
        const select = form.querySelector('[data-format]');
        select.innerHTML = formats.map(f => `<option value="${f.format_id}">${esc(f.name)}</option>`).join('');
        if (t) select.value = t.format_id;
        const dateInput = form.querySelector('[name="event_date"]');
        if (t && t.event_date && String(t.event_date).slice(0, 10) < dateInput.min) dateInput.min = String(t.event_date).slice(0, 10);
        if (t && t.rounds_count) form.querySelector('[name="rounds_count_rr"]').value = String(Math.min(t.rounds_count, 2));
        const help = form.querySelector('[data-format-help]');
        const playoff = form.querySelector('[name="playoff_format_id"]');

        function update() {
            const f = Number(select.value);
            help.textContent = FORMAT_HELP[f] || '';
            playoff.innerHTML = (f === 3 ? '<option value="">Nincs rájátszás</option>' : '') +
                '<option value="1">Egyenes kiesés</option><option value="2">Kétvereséges kiesés</option>';
            if (t && t.format_id === f) playoff.value = t.playoff_format_id ?? '';
            form.querySelectorAll('[data-for]').forEach(el => {
                el.classList.toggle('hide', !el.dataset.for.split(' ').includes(String(f)));
            });
            togglePlayoffOnly();
            toggleRoundsCount();
        }
        const roundsMode = form.querySelector('[name="rounds_mode"]');
        function toggleRoundsCount() {
            const f = Number(select.value);
            const hide = !(f === 5 || (f === 3 && roundsMode.value !== 'open'));
            form.querySelector('[data-rounds-count]').classList.toggle('hide', hide);
        }
        roundsMode.addEventListener('change', toggleRoundsCount);
        function togglePlayoffOnly() {
            const show = Number(select.value) === 3 && playoff.value !== '';
            form.querySelector('[data-playoff-only]').classList.toggle('hide', !show);
        }
        select.addEventListener('change', () => { t = null; update(); });
        playoff.addEventListener('change', togglePlayoffOnly);
        update();
    }

    // űrlap -> API objektum (csak a formátum mezői)
    function collect(form) {
        const d = formData(form);
        const f = Number(d.format_id);
        const body = {
            name: d.name, format_id: f, sport: d.sport, event_date: d.event_date || null, description: d.description,
            sets_to_win: d.sets_to_win || null, points_win: d.points_win, points_draw: d.points_draw, points_loss: d.points_loss,
            allow_draw: !!d.allow_draw
        };
        if (f === 4 || f === 6) body.rounds_count = d.rounds_count_rr;
        if (f === 3 || f === 5) body.rounds_count = d.rounds_count;
        if (f === 3) body.rounds_mode = d.rounds_mode;
        if (f === 6) { body.group_count = d.group_count; body.advance_count = d.advance_count_groups; body.playoff_format_id = d.playoff_format_id; }
        if (f === 3 && d.playoff_format_id) { body.playoff_format_id = d.playoff_format_id; body.advance_count = d.advance_count_dyp; }
        return body;
    }

    window.VLTournamentForm = { mount, collect };
})();
