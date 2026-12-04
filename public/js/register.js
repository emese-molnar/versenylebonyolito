// előnevezési űrlap (fiók nélkül is)
(function () {
    const { API, Auth, esc, toast, formData } = window.VL;

    const storeKey = (code) => `vl_nevezes_${code}`;
    const remembered = (code) => { try { return JSON.parse(localStorage.getItem(storeKey(code)) || '[]'); } catch { return []; } };
    const remember = (code, name) => { try { localStorage.setItem(storeKey(code), JSON.stringify([...remembered(code), name])); } catch { /* privát mód */ } };

    // HTML-t ad vissza, az eseményeket a mount() köti be
    function html(state) {
        const t = state.tournament;
        const user = Auth.user;
        const dyp = !!t.individual_entry;
        if (t.status !== 0) return '';
        if (!t.registration_open) {
            return `<section class="panel"><h3 style="margin-bottom:6px">Nevezés</h3><p class="muted" style="margin:0">A nevezés lezárult. Helyszíni nevezéshez keresd a szervezőt.</p></section>`;
        }
        const mine = remembered(t.public_code);
        const already = state.viewer.my_entry_id
            ? '<p class="small" style="margin:0 0 10px"><b>Már neveztél erre a versenyre.</b></p>'
            : (mine.length ? `<p class="small" style="margin:0 0 10px">Erről az eszközről neveztél: <b>${mine.map(esc).join(', ')}</b>. Visszavonáshoz szólj a szervezőnek.</p>` : '');

        return `<section class="panel" id="registerPanel">
            <h3 style="margin-bottom:4px">Nevezés</h3>
            <p class="small muted">${dyp ? 'Egyénileg nevezel; a párodat fordulónként a rendszer sorsolja.' : 'Nevezz csapatként vagy egyedül; a regisztráció nem kötelező.'}</p>
            ${already}
            <form id="registerForm" novalidate>
                ${user && !state.viewer.my_entry_id ? `<label class="check"><input type="checkbox" name="as_me" checked> Saját fiókommal nevezek (@${esc(user.username)}), így a profilomba is bekerül</label>` : ''}
                ${dyp ? `
                    <label class="field" data-name-field><span>Neved</span><input name="p1" maxlength="50" autocomplete="name" placeholder="Pl. Kovács Bence"></label>`
                : `
                    <label class="field"><span>Csapatnév <span class="muted">(nem kötelező)</span></span><input name="team_name" maxlength="50" placeholder="Ha üres, a nevetekből készül"></label>
                    <div class="row">
                        <label class="field" data-name-field><span>Játékos neve</span><input name="p1" maxlength="50" autocomplete="name"></label>
                        <label class="field"><span>Párod neve <span class="muted">(ha van)</span></span><input name="p2" maxlength="51"></label>
                    </div>`}
                <p class="form-error" role="alert"></p>
                <button type="submit" class="btn btn-primary btn-block">Nevezés elküldése</button>
            </form>
        </section>`;
    }

    function mount(root, state, onDone) {
        const form = root.querySelector('#registerForm');
        if (!form) return;
        const asMe = form.querySelector('[name="as_me"]');
        const nameField = form.querySelector('[data-name-field]');
        const sync = () => { if (nameField) nameField.classList.toggle('hide', !!(asMe && asMe.checked)); };
        if (asMe) asMe.addEventListener('change', sync);
        sync();

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const err = form.querySelector('.form-error');
            const btn = form.querySelector('button[type="submit"]');
            err.textContent = '';
            const d = formData(form);
            const players = [d.as_me ? null : d.p1, d.p2].filter(Boolean);
            btn.disabled = true;
            try {
                const r = await API.post(`/public/${encodeURIComponent(state.tournament.public_code)}/register`, {
                    team_name: d.team_name, players, as_me: !!d.as_me
                });
                remember(state.tournament.public_code, r.team_name || r.display_name || d.p1);
                toast('Sikeres nevezés!');
                onDone();
            } catch (ex) {
                err.textContent = ex.message;
            } finally {
                btn.disabled = false;
            }
        });
    }

    window.VLRegister = { html, mount };
})();
