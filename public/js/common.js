// közös kliensoldali segédek
(function () {
    const store = {
        get(key) { try { return localStorage.getItem(key); } catch { return null; } },
        set(key, value) { try { localStorage.setItem(key, value); } catch { /* privát mód */ } },
        remove(key) { try { localStorage.removeItem(key); } catch { /* privát mód */ } }
    };

    const Auth = {
        get token() { return store.get('vl_token'); },
        get user() { try { return JSON.parse(store.get('vl_user') || 'null'); } catch { return null; } },
        save(token, user) { store.set('vl_token', token); store.set('vl_user', JSON.stringify(user)); },
        clear() { store.remove('vl_token'); store.remove('vl_user'); }
    };

    async function request(method, url, body) {
        const headers = { 'Content-Type': 'application/json' };
        if (Auth.token) headers.Authorization = `Bearer ${Auth.token}`;
        let res;
        try {
            res = await fetch(`/api${url}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
        } catch {
            throw new Error('Nincs kapcsolat a szerverrel. Ellenőrizd az internetkapcsolatot.');
        }
        let data = null;
        try { data = await res.json(); } catch { /* üres válasz */ }
        if (!res.ok) {
            if (res.status === 401 && Auth.token) Auth.clear();
            const err = new Error((data && data.error) || `Hiba történt (${res.status}).`);
            err.status = res.status;
            throw err;
        }
        return data;
    }

    const API = {
        get: (url) => request('GET', url),
        post: (url, body) => request('POST', url, body ?? {}),
        put: (url, body) => request('PUT', url, body ?? {}),
        del: (url, body) => request('DELETE', url, body)
    };

    // HTML-escape (XSS ellen)
    function esc(value) {
        return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    let toastTimer = null;
    function toast(message, type = 'info') {
        let el = document.querySelector('.toast');
        if (!el) {
            el = document.createElement('div');
            el.className = 'toast';
            el.setAttribute('role', 'status');
            el.setAttribute('aria-live', 'polite');
            document.body.appendChild(el);
        }
        el.textContent = message;
        el.classList.toggle('error', type === 'error');
        el.classList.remove('hide');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.classList.add('hide'), type === 'error' ? 5000 : 2600);
    }

    // saját megerősítő ablak (mobilon is jó)
    function confirmDialog(text, okLabel = 'Rendben', danger = false) {
        return new Promise(resolve => {
            const dlg = document.createElement('dialog');
            dlg.className = 'confirm';
            dlg.innerHTML = `<p>${esc(text)}</p>
                <div class="confirm-actions">
                    <button class="btn" value="no" type="button">Mégse</button>
                    <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" value="yes" type="button">${esc(okLabel)}</button>
                </div>`;
            document.body.appendChild(dlg);
            const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
            dlg.querySelectorAll('button').forEach(b => b.addEventListener('click', () => done(b.value === 'yes')));
            dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(false); });
            dlg.showModal();
        });
    }

    const STATUS_LABEL = ['Előkészület', 'Folyamatban', 'Lezárult'];
    const statusChip = (s) => `<span class="chip status status-${s}">${STATUS_LABEL[s] || ''}</span>`;

    function formatDate(d) {
        if (!d) return '';
        const [y, m, day] = String(d).slice(0, 10).split('-');
        return `${y}. ${m}. ${day}.`;
    }

    // fejléc: márka és profilmenü
    function renderTopbar() {
        const user = Auth.user;
        const bar = document.createElement('header');
        bar.className = 'topbar';
        const icon = '<span class="user-icon" aria-hidden="true"><svg viewBox="0 0 16 16" fill="currentColor"><circle cx="8" cy="5" r="3"/><path d="M2 15c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5z"/></svg></span>';
        // profilkör monogrammal
        const initials = user ? ((user.lastname || '')[0] || '') + ((user.firstname || '')[0] || '') || (user.username || '?')[0] : '';
        const avatar = user ? `<span class="avatar" aria-hidden="true">${esc(initials.toUpperCase())}</span>` : '';
        bar.innerHTML = `<div class="topbar-inner">
            <a class="brand" href="/"><span class="brand-ball" aria-hidden="true"></span>Versenylebonyolító</a>
            <nav aria-label="Fő navigáció">
                ${user
                    ? `<div class="user-menu">
                           <button type="button" id="userMenuBtn" aria-haspopup="menu" aria-expanded="false" aria-controls="userMenu" aria-label="Fiókmenü: ${esc(user.username)}">
                               <span class="user-name">${esc(user.username)}</span>${avatar}<span class="caret" aria-hidden="true"></span>
                           </button>
                           <div class="menu hide" id="userMenu" role="menu">
                               <div class="menu-head" role="presentation">
                                   <span class="avatar avatar-lg" aria-hidden="true">${esc(initials.toUpperCase())}</span>
                                   <span><b>${esc(`${user.lastname || ''} ${user.firstname || ''}`.trim() || user.username)}</b><small>@${esc(user.username)}</small></span>
                               </div>
                               <a role="menuitem" href="/profil.html?u=${encodeURIComponent(user.username)}">Profilom</a>
                               <a role="menuitem" href="/fiok.html">Fiókbeállítások</a>
                               <a role="menuitem" href="/adatvedelem.html">Adatkezelés</a>
                               <hr role="separator">
                               <button type="button" role="menuitem" id="logoutBtn">Kilépés</button>
                           </div>
                       </div>`
                    : `<a href="/belepes.html?vissza=${encodeURIComponent(location.pathname + location.search)}">${icon}Belépés</a>`}
            </nav></div>`;
        document.body.prepend(bar);
        // lábléc: ÁSZF, adatkezelés, fiók
        const foot = document.createElement('footer');
        foot.className = 'site-footer';
        foot.innerHTML = `<a href="/aszf.html">ÁSZF</a> · <a href="/adatvedelem.html">Adatkezelési tájékoztató</a>${user ? ' · <a href="/fiok.html">Fiókbeállítások</a>' : ''}`;
        document.body.appendChild(foot);

        const btn = bar.querySelector('#userMenuBtn');
        if (!btn) return;
        const menu = bar.querySelector('#userMenu');
        const setOpen = (open) => {
            menu.classList.toggle('hide', !open);
            btn.setAttribute('aria-expanded', String(open));
            if (open) menu.querySelector('[role="menuitem"]').focus();
        };
        btn.addEventListener('click', (e) => { e.stopPropagation(); setOpen(menu.classList.contains('hide')); });
        document.addEventListener('click', (e) => { if (!menu.contains(e.target)) setOpen(false); });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.classList.contains('hide')) { setOpen(false); btn.focus(); } });
        bar.querySelector('#logoutBtn').addEventListener('click', () => { Auth.clear(); location.href = '/'; });
    }

    // űrlap -> objektum
    function formData(form) {
        const out = {};
        for (const el of form.elements) {
            if (!el.name || el.disabled) continue;
            if (el.type === 'checkbox') out[el.name] = el.checked;
            else out[el.name] = el.value;
        }
        return out;
    }

    // nevezés tagjai, profil-linkkel
    function membersLine(e, individual) {
        const ms = e.members || [];
        const member = (m) => m.username
            ? `${individual ? '' : esc(m.name) + ' '}<a href="/profil.html?u=${encodeURIComponent(m.username)}">@${esc(m.username)}</a>`
            : esc(m.name);
        const show = individual ? ms.some(m => m.username) : ms.length && (ms.some(m => m.username) || ms.map(m => m.name).join(' & ') !== e.name);
        return show ? `<span class="small muted">${ms.filter(m => !individual || m.username).map(member).join(', ')}</span>` : '';
    }

    window.VL = { API, Auth, esc, membersLine, toast, confirmDialog, statusChip, formatDate, renderTopbar, formData, STATUS_LABEL };
})();
