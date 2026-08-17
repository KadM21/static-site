/* ===================================================================
   js/admin-ui.js — Content Studio
   -------------------------------------------------------------------
   Three screens, gated in order:

       login  →  forced password change  →  studio

   The middle screen is not decorative. The server returns 403 with
   code "must_change_password" on every admin route while the flag is
   set, so the studio genuinely cannot be used until it is cleared —
   the UI simply reflects a rule that is enforced server-side.

   No framework, no build step: this file is served as-is, matching how
   the rest of the site works.
   =================================================================== */

(function (global) {
    'use strict';

    const API = global.AdminAPI;

    const state = {
        admin: null,
        view: 'dashboard',
        series: [],
        openSeries: {},      // seriesId -> bool
        openBooks: {},       // bookId   -> bool
        selection: null,     // { type, id }
        chapter: null,       // currently loaded chapter (full row)
        page: null,
        dirty: false,
        splitPreview: true
    };

    /* ============================ utilities =========================== */

    const $  = (sel, root = document) => root.querySelector(sel);
    const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

    /**
     * Escape before interpolating anything into innerHTML.
     *
     * Titles here come from the database, which is written by staff —
     * but "trusted author" is not the same as "safe HTML", and an
     * imported file could carry anything at all.
     */
    function esc(s) {
        return String(s === null || s === undefined ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    /** Arabic text needs dir="rtl" or it renders backwards in this LTR tool. */
    const AR = /[\u0600-\u06FF\u0750-\u077F]/;
    function dirAttr(text) {
        return AR.test(String(text || '')) ? ' dir="rtl" lang="ar"' : '';
    }

    function toast(message, kind) {
        const host = $('#toast-host');
        if (!host) return;
        const el = document.createElement('div');
        el.className = 'toast' + (kind ? ' toast-' + kind : '');
        el.textContent = message;
        host.appendChild(el);
        setTimeout(() => {
            el.style.opacity = '0';
            setTimeout(() => el.remove(), 250);
        }, kind === 'error' ? 5000 : 2800);
    }

    function status(text, kind) {
        const el = $('#save-status');
        if (!el) return;
        el.textContent = text || '';
        el.className = 'topbar-status' + (kind ? ' is-' + kind : '');
        if (kind === 'saved') setTimeout(() => { if (el.textContent === text) status(''); }, 2500);
    }

    function fmtDate(iso) {
        if (!iso) return '—';
        const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z');
        if (isNaN(d)) return iso;
        const diff = (Date.now() - d.getTime()) / 1000;
        if (diff < 60) return 'just now';
        if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
        if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
        if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
        return d.toLocaleDateString();
    }

    /**
     * Central error reporter.
     *
     * Session loss and the forced-change flag are not "errors" to show
     * in a toast — they are state transitions, so they route back to
     * the matching screen instead.
     */
    function fail(res, fallback) {
        if (res.status === 401) {
            state.admin = null;
            showLogin('Your session expired. Please sign in again.');
            return true;
        }
        if (res.status === 403 && res.data && res.data.code === 'must_change_password') {
            showPasswordChange();
            return true;
        }
        toast((res.data && res.data.error) || fallback || 'Something went wrong', 'error');
        return false;
    }

    /* ============================== screens =========================== */

    function showScreen(which) {
        $('#login-screen').hidden    = which !== 'login';
        $('#password-screen').hidden = which !== 'password';
        $('#studio').hidden          = which !== 'studio';
    }

    function showLogin(message) {
        showScreen('login');
        const err = $('#login-error');
        if (message) { err.textContent = message; err.hidden = false; }
        else { err.hidden = true; }
        const u = $('#login-username');
        if (u) setTimeout(() => u.focus(), 50);
    }

    function showPasswordChange() {
        showScreen('password');
        if (state.admin) $('#pw-username').value = state.admin.username;
        $('#password-error').hidden = true;
        setTimeout(() => $('#pw-current').focus(), 50);
    }

    async function showStudio() {
        showScreen('studio');
        $('#who').textContent = state.admin.name || state.admin.username;
        $('#role-chip').textContent = state.admin.role;
        $('#api-base').textContent = API.base || '(same origin)';

        // Editors never see the staff tab. The server enforces this too;
        // hiding it just avoids offering a button that always 403s.
        const staffNav = $('.nav-item[data-requires="admin"]');
        if (staffNav) staffNav.hidden = state.admin.role !== 'admin';

        switchView(state.view);
    }

    /* ============================== boot ============================== */

    async function boot() {
        wireGlobal();

        const res = await API.me();
        if (!res.ok || !res.data.authenticated) {
            showLogin();
            return;
        }

        state.admin = res.data.admin;
        if (state.admin.mustChangePassword) showPasswordChange();
        else showStudio();
    }

    /* ============================ auth wiring ========================= */

    function wireAuth() {
        $('#login-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            const btn = $('#login-submit');
            const err = $('#login-error');
            btn.disabled = true;
            btn.textContent = 'Signing in…';
            err.hidden = true;

            const res = await API.login(
                $('#login-username').value.trim(),
                $('#login-password').value
            );

            btn.disabled = false;
            btn.textContent = 'Sign in';

            if (!res.ok) {
                err.textContent = (res.data && res.data.error) || 'Sign-in failed';
                err.hidden = false;
                $('#login-password').value = '';
                return;
            }

            state.admin = res.data.admin;
            $('#login-password').value = '';

            if (res.data.mustChangePassword) showPasswordChange();
            else showStudio();
        });

        // Live strength feedback that mirrors the server's rule, so the
        // first thing a new editor sees is not a rejection.
        $('#pw-new').addEventListener('input', (e) => {
            const pw = e.target.value;
            let score = 0;
            if (pw.length >= 12) score++;
            if (pw.length >= 16) score++;
            let classes = 0;
            if (/[a-z]/.test(pw)) classes++;
            if (/[A-Z]/.test(pw)) classes++;
            if (/[0-9]/.test(pw)) classes++;
            if (/[^A-Za-z0-9]/.test(pw)) classes++;
            if (classes >= 3) score++;
            if (classes === 4) score++;

            const pct = [0, 25, 50, 75, 100][Math.min(score, 4)];
            const colours = ['#dc2626', '#dc2626', '#f0b429', '#059669', '#059669'];
            const labels = ['Too short', 'Weak', 'Fair', 'Good', 'Strong'];

            $('#pw-meter-bar').style.width = pct + '%';
            $('#pw-meter-bar').style.background = colours[Math.min(score, 4)];
            $('#pw-meter-label').textContent = pw ? labels[Math.min(score, 4)] : '—';
        });

        $('#password-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            const err = $('#password-error');
            const btn = $('#password-submit');
            err.hidden = true;

            const current = $('#pw-current').value;
            const next = $('#pw-new').value;

            if (next !== $('#pw-confirm').value) {
                err.textContent = 'The two new passwords do not match.';
                err.hidden = false;
                return;
            }

            btn.disabled = true;
            btn.textContent = 'Saving…';
            const res = await API.changePassword(current, next);
            btn.disabled = false;
            btn.textContent = 'Set password and continue';

            if (!res.ok) {
                err.textContent = (res.data && res.data.error) || 'Could not change the password';
                err.hidden = false;
                return;
            }

            $('#pw-current').value = $('#pw-new').value = $('#pw-confirm').value = '';
            const me = await API.me();
            if (me.ok && me.data.authenticated) state.admin = me.data.admin;
            toast('Password updated', 'ok');
            showStudio();
        });

        $('#password-signout').addEventListener('click', signOut);
        $('#btn-signout').addEventListener('click', signOut);
    }

    async function signOut() {
        if (state.dirty && !confirm('You have unsaved changes. Sign out anyway?')) return;
        await API.logout();
        state.admin = null;
        state.dirty = false;
        showLogin();
    }

    /* ============================ navigation ========================== */

    function wireGlobal() {
        wireAuth();

        $$('.nav-item').forEach((btn) => {
            btn.addEventListener('click', () => switchView(btn.dataset.view));
        });

        $('#nav-toggle').addEventListener('click', () => {
            $('#sidebar').classList.toggle('is-open');
        });

        $('#modal-close').addEventListener('click', closeModal);
        $('#modal-backdrop').addEventListener('click', (e) => {
            if (e.target === $('#modal-backdrop')) closeModal();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && !$('#modal-backdrop').hidden) closeModal();
            // Ctrl/Cmd+S saves the open editor rather than the page.
            if ((e.ctrlKey || e.metaKey) && e.key === 's') {
                const save = $('#btn-save-chapter') || $('#btn-save-page');
                if (save) { e.preventDefault(); save.click(); }
            }
        });

        $('#btn-new-series').addEventListener('click', () => seriesModal(null));
        $('#btn-new-page').addEventListener('click', () => pageModal(null));
        $('#btn-new-admin').addEventListener('click', () => adminModal());
        $('#btn-refresh-audit').addEventListener('click', loadAudit);
        $('#btn-export').addEventListener('click', doExport);
        $('#btn-import').addEventListener('click', () => $('#import-file').click());
        $('#import-file').addEventListener('change', doImport);

        // The browser's own guard against closing a tab mid-edit.
        global.addEventListener('beforeunload', (e) => {
            if (state.dirty) { e.preventDefault(); e.returnValue = ''; }
        });
    }

    function switchView(view) {
        if (state.dirty && view !== state.view &&
            !confirm('You have unsaved changes. Leave this editor?')) return;

        state.dirty = false;
        state.view = view;

        $$('.nav-item').forEach((b) => b.classList.toggle('is-active', b.dataset.view === view));
        $$('.view').forEach((v) => v.classList.toggle('is-active', v.dataset.view === view));
        $('#sidebar').classList.remove('is-open');

        if (view === 'dashboard') loadDashboard();
        if (view === 'content')   loadContentTree();
        if (view === 'pages')     loadPages();
        if (view === 'staff')     loadStaff();
        if (view === 'audit')     loadAudit();
    }

    /* ============================= dashboard ========================== */

    async function loadDashboard() {
        const res = await API.stats();
        if (!res.ok) { fail(res, 'Could not load the dashboard'); return; }

        const s = res.data.stats;
        const cards = [
            { label: 'Series',   v: s.series },
            { label: 'Books',    v: s.books },
            { label: 'Chapters', v: s.chapters },
            { label: 'Pages',    v: s.pages }
        ];

        $('#stat-grid').innerHTML = cards.map((c) => `
            <div class="stat">
              <div class="stat-value">${c.v.total}</div>
              <div class="stat-label">${esc(c.label)}</div>
              <div class="stat-meta">${c.v.published} published</div>
            </div>
        `).join('') + `
            <div class="stat">
              <div class="stat-value">${Number(s.words || 0).toLocaleString()}</div>
              <div class="stat-label">Words</div>
              <div class="stat-meta">across all chapters</div>
            </div>`;

        const recent = res.data.recent || [];
        $('#recent-activity').innerHTML = recent.length
            ? `<div class="data-list">${recent.map((r) => `
                <div class="data-row">
                  <div class="data-main">
                    <div class="audit-action">${esc(r.action)}</div>
                    <div class="data-meta">${esc(r.actor || 'system')} · ${esc(fmtDate(r.at))}</div>
                  </div>
                </div>`).join('')}</div>`
            : '<p class="muted">Nothing yet. Create a series to get started.</p>';
    }

    /* =========================== content tree ========================= */

    async function loadContentTree() {
        const res = await API.listSeries();
        if (!res.ok) { fail(res, 'Could not load series'); return; }

        state.series = res.data.series || [];
        const tree = $('#content-tree');

        if (!state.series.length) {
            tree.innerHTML = `
                <div class="empty-state">
                  <div class="empty-mark">▦</div>
                  <p>No series yet.</p>
                  <button class="btn btn-primary btn-sm" id="tree-first-series">+ Create the first one</button>
                </div>`;
            $('#tree-first-series').addEventListener('click', () => seriesModal(null));
            return;
        }

        // Series rows are rendered first; books and chapters are fetched
        // only when a series is expanded, so opening the tab costs one
        // request no matter how large the library grows.
        tree.innerHTML = state.series.map((s) => `
            <div class="tree-node" data-series="${esc(s.id)}">
              <button class="tree-row tree-row-series" data-action="toggle-series" data-id="${esc(s.id)}">
                <span class="tree-caret">▶</span>
                <span class="tree-label"${dirAttr(s.title)}>${esc(s.title)}</span>
                <span class="tree-badge">${s.bookCount}</span>
              </button>
              <div class="tree-children" data-children="${esc(s.id)}"></div>
            </div>
        `).join('');

        tree.addEventListener('click', onTreeClick);

        // Restore whatever was open before the reload.
        for (const s of state.series) {
            if (state.openSeries[s.id]) await expandSeries(s.id, true);
        }
    }

    async function onTreeClick(e) {
        const btn = e.target.closest('[data-action]');
        if (!btn) return;
        const { action, id } = btn.dataset;

        if (action === 'toggle-series')  return expandSeries(id);
        if (action === 'select-series')  return selectSeries(id);
        if (action === 'toggle-book')    return expandBook(id);
        if (action === 'select-book')    return selectBook(id);
        if (action === 'select-chapter') return selectChapter(id);
        if (action === 'add-book')       return bookModal(id, null);
        if (action === 'add-chapter')    return chapterModal(id, null);
    }

    async function expandSeries(seriesId, force) {
        const holder = $(`[data-children="${CSS.escape(seriesId)}"]`);
        const caret = $(`[data-action="toggle-series"][data-id="${CSS.escape(seriesId)}"] .tree-caret`);
        if (!holder) return;

        const isOpen = holder.classList.contains('is-open');
        if (isOpen && !force) {
            holder.classList.remove('is-open');
            caret.classList.remove('is-open');
            state.openSeries[seriesId] = false;
            return;
        }

        state.openSeries[seriesId] = true;
        holder.classList.add('is-open');
        caret.classList.add('is-open');

        if (!holder.dataset.loaded) {
            holder.innerHTML = '<p class="muted small" style="padding:.4rem 2.4rem">Loading…</p>';
            const res = await API.getSeries(seriesId);
            if (!res.ok) { fail(res, 'Could not load that series'); return; }

            const books = res.data.books || [];
            holder.innerHTML = `
                <button class="tree-row tree-row-book" data-action="select-series" data-id="${esc(seriesId)}"
                        style="color:var(--text-soft);font-weight:500">⚙ Series settings</button>
                ${books.map((b) => `
                  <div class="tree-node">
                    <button class="tree-row tree-row-book" data-action="toggle-book" data-id="${esc(b.id)}">
                      <span class="tree-caret">▶</span>
                      <span class="tree-label"${dirAttr(b.title || b.titleEn)}>${
                          esc(b.title || b.titleEn || b.dirName)}</span>
                      <span class="tree-badge">${(b.chapters || []).length}</span>
                    </button>
                    <div class="tree-children" data-book-children="${esc(b.id)}">
                      ${(b.chapters || []).map((c) => `
                        <button class="tree-row tree-row-chapter" data-action="select-chapter" data-id="${esc(c.id)}">
                          <span class="tree-label"${dirAttr(c.title)}>${esc(c.title || c.filename)}</span>
                          <span class="tree-badge">${c.status === 'published' ? '●' : '○'}</span>
                        </button>`).join('')}
                      <button class="tree-add" data-action="add-chapter" data-id="${esc(b.id)}">
                        + chapter
                      </button>
                    </div>
                  </div>`).join('')}
                <button class="tree-add tree-add-book" data-action="add-book" data-id="${esc(seriesId)}">
                  + book
                </button>`;
            holder.dataset.loaded = '1';

            for (const b of books) if (state.openBooks[b.id]) expandBook(b.id, true);
        }
    }

    function expandBook(bookId, force) {
        const holder = $(`[data-book-children="${CSS.escape(bookId)}"]`);
        const caret = $(`[data-action="toggle-book"][data-id="${CSS.escape(bookId)}"] .tree-caret`);
        if (!holder) return;

        const isOpen = holder.classList.contains('is-open');
        if (isOpen && !force) {
            holder.classList.remove('is-open');
            caret.classList.remove('is-open');
            state.openBooks[bookId] = false;
            return;
        }
        holder.classList.add('is-open');
        caret.classList.add('is-open');
        state.openBooks[bookId] = true;
        selectBook(bookId);
    }

    function markSelected(action, id) {
        $$('.tree-row').forEach((r) => r.classList.remove('is-selected'));
        const el = $(`[data-action="${action}"][data-id="${CSS.escape(id)}"]`);
        if (el) el.classList.add('is-selected');
    }

    /* ========================== series detail ========================= */

    async function selectSeries(seriesId) {
        markSelected('select-series', seriesId);
        const res = await API.getSeries(seriesId);
        if (!res.ok) { fail(res, 'Could not load that series'); return; }

        const s = res.data.series;
        const books = res.data.books || [];

        $('#content-detail').innerHTML = `
            <div class="detail-head">
              <div>
                <div class="detail-title"${dirAttr(s.title)}>${esc(s.title)}</div>
                <div class="detail-path">content/${esc(s.slug)}/series.json</div>
              </div>
              <div class="detail-actions">
                <span class="chip chip-${esc(s.status)}">${esc(s.status)}</span>
                <button class="btn btn-outline btn-sm" id="btn-edit-series">Edit</button>
                <button class="btn btn-sm" id="btn-toggle-series-status">
                  ${s.status === 'published' ? 'Unpublish' : 'Publish'}
                </button>
                <button class="btn btn-danger btn-sm" id="btn-delete-series">Delete</button>
              </div>
            </div>

            <div class="field-row">
              <div><span class="field-label">English title</span><div>${esc(s.titleEn || '—')}</div></div>
              <div><span class="field-label">French title</span><div>${esc(s.titleFr || '—')}</div></div>
            </div>
            <div class="field-row">
              <div><span class="field-label">Language / direction</span>
                   <div>${esc(s.language)} · ${esc(s.direction)}</div></div>
              <div><span class="field-label">Publisher</span><div>${esc(s.publisher || '—')}</div></div>
            </div>

            <h3 class="section-title">Access strategy</h3>
            <p class="muted small">
              Entry <em>N</em> applies to book <em>N</em>. Books past the end of
              the list inherit the last entry.
            </p>
            <div class="data-list">
              ${(s.accessStrategy || []).map((a, i) => `
                <div class="data-row">
                  <div class="data-main">
                    <div class="data-title">Book ${i + 1} — ${esc(a.mode)}</div>
                    <div class="data-meta">${esc(describeAccess(a))}</div>
                  </div>
                </div>`).join('') || '<p class="muted">No strategy set — everything is free.</p>'}
            </div>

            <h3 class="section-title">Books (${books.length})</h3>
            <div class="data-list">
              ${books.map((b) => `
                <div class="data-row">
                  <div class="data-main">
                    <div class="data-title"${dirAttr(b.title || b.titleEn)}>
                      ${esc(b.title || b.titleEn || b.dirName)}
                    </div>
                    <div class="data-meta">
                      ${esc(b.dirName)} · ${(b.chapters || []).length} chapters ·
                      <span class="chip chip-${esc(b.status)}">${esc(b.status)}</span>
                    </div>
                  </div>
                </div>`).join('') || '<p class="muted">No books yet.</p>'}
            </div>`;

        $('#btn-edit-series').addEventListener('click', () => seriesModal(s));
        $('#btn-toggle-series-status').addEventListener('click', async () => {
            const next = s.status === 'published' ? 'draft' : 'published';
            const r = await API.updateSeries(s.id, { status: next });
            if (!r.ok) return fail(r, 'Could not change the status');
            toast(`Series ${next === 'published' ? 'published' : 'unpublished'}`, 'ok');
            selectSeries(seriesId);
        });
        $('#btn-delete-series').addEventListener('click', () => confirmDeleteSeries(s));
    }

    function describeAccess(a) {
        if (a.mode === 'free') return 'Open to everyone';
        if (a.mode === 'quiz') return `Pass a quiz at ${a.passScore || 70}%`;
        if (a.mode === 'affiliate') return `Refer ${a.minAffiliates || 3} readers`;
        if (a.mode === 'purchase') return `Purchase — ${a.priceBTC || 0} ${a.currency || 'BTC'}`;
        return a.mode;
    }

    function seriesModal(existing) {
        const s = existing || {};
        openModal(existing ? 'Edit series' : 'New series', `
            <div class="field">
              <span class="field-label">Title (primary, usually Arabic) *</span>
              <input type="text" id="f-title" value="${esc(s.title || '')}"${dirAttr(s.title)}>
            </div>
            <div class="field-row">
              <div class="field"><span class="field-label">English title</span>
                <input type="text" id="f-titleEn" value="${esc(s.titleEn || '')}" dir="ltr"></div>
              <div class="field"><span class="field-label">French title</span>
                <input type="text" id="f-titleFr" value="${esc(s.titleFr || '')}" dir="ltr"></div>
            </div>
            <div class="field">
              <span class="field-label">Subtitle</span>
              <input type="text" id="f-subtitle" value="${esc(s.subtitle || '')}"${dirAttr(s.subtitle)}>
            </div>
            <div class="field-row">
              <div class="field"><span class="field-label">Slug</span>
                <input type="text" id="f-slug" value="${esc(s.slug || '')}" dir="ltr"
                       placeholder="meta-omega">
                <span class="field-help">URL and folder name. Leave blank to derive it.</span></div>
              <div class="field"><span class="field-label">Code</span>
                <input type="text" id="f-code" value="${esc(s.code || '')}" placeholder="Ω" maxlength="8"></div>
            </div>
            <div class="field-row">
              <div class="field"><span class="field-label">Language</span>
                <select id="f-language">
                  <option value="ar"${s.language === 'ar' ? ' selected' : ''}>Arabic</option>
                  <option value="en"${s.language === 'en' ? ' selected' : ''}>English</option>
                  <option value="fr"${s.language === 'fr' ? ' selected' : ''}>French</option>
                </select></div>
              <div class="field"><span class="field-label">Direction</span>
                <select id="f-direction">
                  <option value="rtl"${s.direction !== 'ltr' ? ' selected' : ''}>Right to left</option>
                  <option value="ltr"${s.direction === 'ltr' ? ' selected' : ''}>Left to right</option>
                </select></div>
            </div>
            <div class="field-row">
              <div class="field"><span class="field-label">Publisher</span>
                <input type="text" id="f-publisher" value="${esc(s.publisher || '')}"></div>
              <div class="field"><span class="field-label">Status</span>
                <select id="f-status">
                  <option value="draft"${s.status !== 'published' ? ' selected' : ''}>Draft</option>
                  <option value="published"${s.status === 'published' ? ' selected' : ''}>Published</option>
                </select></div>
            </div>
            <div class="field">
              <span class="field-label">Access strategy (JSON)</span>
              <textarea id="f-access" rows="6" dir="ltr" class="mono">${
                  esc(JSON.stringify(s.accessStrategy || [{ mode: 'free' }], null, 2))}</textarea>
              <span class="field-help">
                One entry per book. Modes: free, quiz, affiliate, purchase.
              </span>
            </div>
        `, [
            { label: 'Cancel', class: 'btn-ghost', action: closeModal },
            {
                label: existing ? 'Save changes' : 'Create series',
                class: 'btn-primary',
                action: async (btn) => {
                    let accessStrategy;
                    try {
                        accessStrategy = JSON.parse($('#f-access').value);
                        if (!Array.isArray(accessStrategy)) throw new Error('not an array');
                    } catch (err) {
                        toast('Access strategy must be a JSON array', 'error');
                        return;
                    }

                    const payload = {
                        title: $('#f-title').value.trim(),
                        titleEn: $('#f-titleEn').value.trim(),
                        titleFr: $('#f-titleFr').value.trim(),
                        subtitle: $('#f-subtitle').value.trim(),
                        slug: $('#f-slug').value.trim(),
                        code: $('#f-code').value.trim(),
                        language: $('#f-language').value,
                        direction: $('#f-direction').value,
                        publisher: $('#f-publisher').value.trim(),
                        status: $('#f-status').value,
                        accessStrategy
                    };
                    if (!payload.title) { toast('A title is required', 'error'); return; }

                    btn.disabled = true;
                    const res = existing
                        ? await API.updateSeries(existing.id, payload)
                        : await API.createSeries(payload);
                    btn.disabled = false;

                    if (!res.ok) return fail(res, 'Could not save the series');
                    closeModal();
                    toast(existing ? 'Series saved' : 'Series created', 'ok');
                    delete state.openSeries[existing ? existing.id : ''];
                    loadContentTree();
                }
            }
        ]);
    }

    function confirmDeleteSeries(s) {
        openModal('Delete series', `
            <div class="alert alert-error">
              This deletes the series, every book in it and every chapter in those
              books. It cannot be undone from the studio.
            </div>
            <p>Type <code>${esc(s.slug)}</code> to confirm.</p>
            <div class="field">
              <input type="text" id="f-confirm" dir="ltr" placeholder="${esc(s.slug)}" autocomplete="off">
            </div>
        `, [
            { label: 'Cancel', class: 'btn-ghost', action: closeModal },
            {
                label: 'Delete permanently',
                class: 'btn-danger',
                action: async (btn) => {
                    const typed = $('#f-confirm').value.trim();
                    if (typed !== s.slug) { toast('The confirmation does not match', 'error'); return; }
                    btn.disabled = true;
                    const res = await API.deleteSeries(s.id, typed);
                    btn.disabled = false;
                    if (!res.ok) return fail(res, 'Could not delete the series');
                    closeModal();
                    toast('Series deleted', 'ok');
                    $('#content-detail').innerHTML =
                        '<div class="empty-state"><div class="empty-mark">▦</div><p>Series deleted.</p></div>';
                    loadContentTree();
                }
            }
        ]);
    }

    /* =========================== book detail ========================== */

    async function selectBook(bookId) {
        markSelected('toggle-book', bookId);
        const res = await API.getBook(bookId);
        if (!res.ok) { fail(res, 'Could not load that book'); return; }

        const b = res.data.book;
        const chapters = res.data.chapters || [];

        $('#content-detail').innerHTML = `
            <div class="detail-head">
              <div>
                <div class="detail-title"${dirAttr(b.title || b.titleEn)}>
                  ${esc(b.title || b.titleEn || b.dirName)}
                </div>
                <div class="detail-path">${esc(b.dirName)}/ · book ${b.number}</div>
              </div>
              <div class="detail-actions">
                <span class="chip chip-${esc(b.status)}">${esc(b.status)}</span>
                <button class="btn btn-outline btn-sm" id="btn-edit-book">Edit</button>
                <button class="btn btn-sm" id="btn-toggle-book-status">
                  ${b.status === 'published' ? 'Unpublish' : 'Publish'}
                </button>
                <button class="btn btn-danger btn-sm" id="btn-delete-book">Delete</button>
              </div>
            </div>

            <div class="field-row">
              <div><span class="field-label">Track</span><div>${esc(b.track || '—')}</div></div>
              <div><span class="field-label">Hours</span><div>${esc(String(b.hours || 0))}</div></div>
            </div>
            ${b.summary ? `<div style="margin-top:1rem"><span class="field-label">Summary</span>
                            <div${dirAttr(b.summary)}>${esc(b.summary)}</div></div>` : ''}

            <h3 class="section-title">Chapters (${chapters.length})</h3>
            <p class="muted small">Use ↑ ↓ to reorder. Order is saved immediately.</p>
            <div class="data-list" id="chapter-list">
              ${chapters.map((c, i) => `
                <div class="data-row" data-chapter="${esc(c.id)}">
                  <div class="data-main">
                    <div class="data-title"${dirAttr(c.title)}>${esc(c.title || c.filename)}</div>
                    <div class="data-meta">
                      <code>${esc(c.filename)}</code> · ${esc(c.kind)} ·
                      ${c.words || 0} words · ${c.minutes || 0} min ·
                      <span class="chip chip-${esc(c.status)}">${esc(c.status)}</span>
                    </div>
                  </div>
                  <div class="data-actions">
                    <button class="btn btn-ghost btn-sm" data-move="up"   data-id="${esc(c.id)}"
                            ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
                    <button class="btn btn-ghost btn-sm" data-move="down" data-id="${esc(c.id)}"
                            ${i === chapters.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>
                    <button class="btn btn-outline btn-sm" data-open="${esc(c.id)}">Open</button>
                  </div>
                </div>`).join('') || '<p class="muted">No chapters yet.</p>'}
            </div>
            <div style="margin-top:1rem">
              <button class="btn btn-primary btn-sm" id="btn-add-chapter">+ New chapter</button>
            </div>`;

        $('#btn-edit-book').addEventListener('click', () => bookModal(b.seriesId, b));
        $('#btn-add-chapter').addEventListener('click', () => chapterModal(bookId, null));
        $('#btn-toggle-book-status').addEventListener('click', async () => {
            const next = b.status === 'published' ? 'draft' : 'published';
            const r = await API.updateBook(b.id, { status: next });
            if (!r.ok) return fail(r, 'Could not change the status');
            toast(`Book ${next === 'published' ? 'published' : 'unpublished'}`, 'ok');
            selectBook(bookId);
        });
        $('#btn-delete-book').addEventListener('click', () => confirmDeleteBook(b, chapters.length));

        $('#chapter-list').addEventListener('click', async (e) => {
            const open = e.target.closest('[data-open]');
            if (open) return selectChapter(open.dataset.open);

            const move = e.target.closest('[data-move]');
            if (!move) return;

            const idx = chapters.findIndex((c) => c.id === move.dataset.id);
            const swap = move.dataset.move === 'up' ? idx - 1 : idx + 1;
            if (swap < 0 || swap >= chapters.length) return;

            const reordered = chapters.slice();
            [reordered[idx], reordered[swap]] = [reordered[swap], reordered[idx]];

            const r = await API.reorderChapters(bookId,
                reordered.map((c, i) => ({ id: c.id, position: (i + 1) * 10 })));
            if (!r.ok) return fail(r, 'Could not reorder');
            selectBook(bookId);
        });
    }

    function bookModal(seriesId, existing) {
        const b = existing || {};
        openModal(existing ? 'Edit book' : 'New book', `
            <div class="field">
              <span class="field-label">Title (primary)</span>
              <input type="text" id="f-title" value="${esc(b.title || '')}"${dirAttr(b.title)}>
            </div>
            <div class="field-row">
              <div class="field"><span class="field-label">English title</span>
                <input type="text" id="f-titleEn" value="${esc(b.titleEn || '')}" dir="ltr"></div>
              <div class="field"><span class="field-label">French title</span>
                <input type="text" id="f-titleFr" value="${esc(b.titleFr || '')}" dir="ltr"></div>
            </div>
            <div class="field-row">
              <div class="field"><span class="field-label">Number</span>
                <input type="number" id="f-number" value="${esc(String(b.number || ''))}" min="1"
                       placeholder="auto"></div>
              <div class="field"><span class="field-label">Folder</span>
                <input type="text" id="f-dirName" value="${esc(b.dirName || '')}" dir="ltr"
                       placeholder="book-01" ${existing ? 'disabled' : ''}>
                <span class="field-help">${existing ? 'Fixed after creation.' : 'Derived from the number.'}</span>
              </div>
            </div>
            <div class="field-row">
              <div class="field"><span class="field-label">Track</span>
                <input type="text" id="f-track" value="${esc(b.track || '')}" dir="ltr"
                       placeholder="foundation"></div>
              <div class="field"><span class="field-label">Hours</span>
                <input type="number" id="f-hours" value="${esc(String(b.hours || 0))}" min="0" step="0.5"></div>
            </div>
            <div class="field">
              <span class="field-label">Summary</span>
              <textarea id="f-summary" rows="3"${dirAttr(b.summary)}>${esc(b.summary || '')}</textarea>
            </div>
            <div class="field">
              <span class="field-label">Status</span>
              <select id="f-status">
                <option value="draft"${b.status !== 'published' ? ' selected' : ''}>Draft</option>
                <option value="published"${b.status === 'published' ? ' selected' : ''}>Published</option>
              </select>
            </div>
        `, [
            { label: 'Cancel', class: 'btn-ghost', action: closeModal },
            {
                label: existing ? 'Save changes' : 'Create book',
                class: 'btn-primary',
                action: async (btn) => {
                    const payload = {
                        title: $('#f-title').value.trim(),
                        titleEn: $('#f-titleEn').value.trim(),
                        titleFr: $('#f-titleFr').value.trim(),
                        track: $('#f-track').value.trim(),
                        hours: Number($('#f-hours').value) || 0,
                        summary: $('#f-summary').value.trim(),
                        status: $('#f-status').value
                    };
                    const num = Number($('#f-number').value);
                    if (num) payload.number = num;
                    if (!existing) {
                        const dir = $('#f-dirName').value.trim();
                        if (dir) payload.dirName = dir;
                    }

                    btn.disabled = true;
                    const res = existing
                        ? await API.updateBook(existing.id, payload)
                        : await API.createBook(seriesId, payload);
                    btn.disabled = false;

                    if (!res.ok) return fail(res, 'Could not save the book');
                    closeModal();
                    toast(existing ? 'Book saved' : 'Book created', 'ok');

                    // Force the parent branch to refetch so the new child shows.
                    const holder = $(`[data-children="${CSS.escape(seriesId)}"]`);
                    if (holder) delete holder.dataset.loaded;
                    loadContentTree();
                }
            }
        ]);
    }

    function confirmDeleteBook(b, chapterCount) {
        openModal('Delete book', `
            <div class="alert alert-error">
              This deletes the book and its ${chapterCount} chapter(s).
            </div>
            ${chapterCount > 0 ? `
              <p>Type <code>${esc(b.dirName)}</code> to confirm.</p>
              <div class="field">
                <input type="text" id="f-confirm" dir="ltr" placeholder="${esc(b.dirName)}" autocomplete="off">
              </div>` : '<p>This book is empty and can be removed safely.</p>'}
        `, [
            { label: 'Cancel', class: 'btn-ghost', action: closeModal },
            {
                label: 'Delete',
                class: 'btn-danger',
                action: async (btn) => {
                    const typed = chapterCount > 0 ? $('#f-confirm').value.trim() : b.dirName;
                    if (chapterCount > 0 && typed !== b.dirName) {
                        toast('The confirmation does not match', 'error');
                        return;
                    }
                    btn.disabled = true;
                    const res = await API.deleteBook(b.id, typed);
                    btn.disabled = false;
                    if (!res.ok) return fail(res, 'Could not delete the book');
                    closeModal();
                    toast('Book deleted', 'ok');
                    const holder = $(`[data-children="${CSS.escape(b.seriesId)}"]`);
                    if (holder) delete holder.dataset.loaded;
                    $('#content-detail').innerHTML =
                        '<div class="empty-state"><div class="empty-mark">▦</div><p>Book deleted.</p></div>';
                    loadContentTree();
                }
            }
        ]);
    }

    /* ========================= chapter editor ========================= */

    async function selectChapter(chapterId) {
        markSelected('select-chapter', chapterId);
        const res = await API.getChapter(chapterId);
        if (!res.ok) { fail(res, 'Could not load that chapter'); return; }

        const c = res.data.chapter;
        state.chapter = c;
        state.dirty = false;

        $('#content-detail').innerHTML = `
            <div class="detail-head">
              <div>
                <div class="detail-title"${dirAttr(c.title)}>${esc(c.title || c.filename)}</div>
                <div class="detail-path">${esc(c.filename)} · ${esc(c.kind)}${
                    c.index ? ' ' + c.index : ''}</div>
              </div>
              <div class="detail-actions">
                <span class="chip chip-${esc(c.status)}">${esc(c.status)}</span>
                <button class="btn btn-outline btn-sm" id="btn-chapter-meta">Details</button>
                <button class="btn btn-outline btn-sm" id="btn-chapter-revisions">History</button>
                <button class="btn btn-danger btn-sm" id="btn-delete-chapter">Delete</button>
              </div>
            </div>

            <div class="editor-toolbar">
              <button class="tool-btn" data-md="h2" title="Heading">H2</button>
              <button class="tool-btn" data-md="h3" title="Sub-heading">H3</button>
              <span class="tool-sep"></span>
              <button class="tool-btn" data-md="bold" title="Bold (Ctrl+B)"><b>B</b></button>
              <button class="tool-btn" data-md="italic" title="Italic"><i>I</i></button>
              <button class="tool-btn" data-md="code" title="Code">&lt;/&gt;</button>
              <span class="tool-sep"></span>
              <button class="tool-btn" data-md="ul" title="Bullet list">• List</button>
              <button class="tool-btn" data-md="ol" title="Numbered list">1. List</button>
              <button class="tool-btn" data-md="quote" title="Quote">❝</button>
              <button class="tool-btn" data-md="link" title="Link">🔗</button>
              <button class="tool-btn" data-md="hr" title="Divider">―</button>
              <span class="tool-spacer"></span>
              <button class="tool-btn" id="btn-toggle-preview">Preview</button>
            </div>

            <div class="editor-split${state.splitPreview ? ' is-split' : ''}" id="editor-split">
              <textarea class="editor-area" id="editor"${
                  dirAttr(c.body)} spellcheck="false">${esc(c.body || '')}</textarea>
              ${state.splitPreview ? '<div class="preview-pane prose" id="preview"></div>' : ''}
            </div>

            <div class="editor-foot">
              <span id="editor-stats">${c.words || 0} words · ${c.minutes || 0} min read</span>
              <span>
                <button class="btn btn-sm" id="btn-toggle-chapter-status">
                  ${c.status === 'published' ? 'Unpublish' : 'Publish'}
                </button>
                <button class="btn btn-primary btn-sm" id="btn-save-chapter">Save (⌘S)</button>
              </span>
            </div>`;

        const editor = $('#editor');

        editor.addEventListener('input', () => {
            state.dirty = true;
            status('Unsaved changes', 'saving');
            schedulePreview();
            const words = editor.value.trim().split(/\s+/).filter(Boolean).length;
            $('#editor-stats').textContent =
                `${words} words · ${Math.max(1, Math.round(words / 180))} min read`;
        });

        editor.addEventListener('keydown', (e) => {
            // Tab indents rather than escaping the field — this is a code
            // editor as much as a prose one.
            if (e.key === 'Tab') {
                e.preventDefault();
                const { selectionStart: s, selectionEnd: en, value } = editor;
                editor.value = value.slice(0, s) + '  ' + value.slice(en);
                editor.selectionStart = editor.selectionEnd = s + 2;
                state.dirty = true;
            }
            if ((e.ctrlKey || e.metaKey) && e.key === 'b') { e.preventDefault(); applyMd('bold'); }
        });

        $$('.tool-btn[data-md]').forEach((b) =>
            b.addEventListener('click', () => applyMd(b.dataset.md)));

        $('#btn-toggle-preview').addEventListener('click', () => {
            state.splitPreview = !state.splitPreview;
            selectChapter(chapterId);
        });

        $('#btn-save-chapter').addEventListener('click', () => saveChapter(chapterId));
        $('#btn-chapter-meta').addEventListener('click', () => chapterModal(c.bookId, c));
        $('#btn-chapter-revisions').addEventListener('click', () => revisionsModal(c.id));
        $('#btn-delete-chapter').addEventListener('click', () => confirmDeleteChapter(c));

        $('#btn-toggle-chapter-status').addEventListener('click', async () => {
            const next = c.status === 'published' ? 'draft' : 'published';
            const r = await API.updateChapter(c.id, { status: next });
            if (!r.ok) return fail(r, 'Could not change the status');
            toast(`Chapter ${next === 'published' ? 'published' : 'unpublished'}`, 'ok');
            selectChapter(chapterId);
        });

        if (state.splitPreview) renderPreview();
    }

    let previewTimer = null;
    function schedulePreview() {
        if (!state.splitPreview) return;
        clearTimeout(previewTimer);
        // Debounced: the preview is a server round-trip, and firing it on
        // every keystroke would be both slow and rude to the Worker.
        previewTimer = setTimeout(renderPreview, 450);
    }

    async function renderPreview() {
        const pane = $('#preview');
        const editor = $('#editor');
        if (!pane || !editor) return;
        const res = await API.preview(editor.value);
        if (res.ok && res.data.html !== undefined) pane.innerHTML = res.data.html;
    }

    /** Wrap or prefix the selection with Markdown syntax. */
    function applyMd(kind) {
        const ed = $('#editor');
        if (!ed) return;
        const start = ed.selectionStart;
        const end = ed.selectionEnd;
        const sel = ed.value.slice(start, end);
        let out = sel;
        let caret = null;

        switch (kind) {
            case 'h2':     out = `## ${sel || 'Heading'}`; break;
            case 'h3':     out = `### ${sel || 'Sub-heading'}`; break;
            case 'bold':   out = `**${sel || 'bold text'}**`; break;
            case 'italic': out = `*${sel || 'italic text'}*`; break;
            case 'code':   out = `\`${sel || 'code'}\``; break;
            case 'quote':  out = `> ${sel || 'quotation'}`; break;
            case 'hr':     out = `\n---\n`; break;
            case 'link':   out = `[${sel || 'label'}](https://)`; caret = out.length - 1; break;
            case 'ul':
                out = (sel || 'item').split('\n').map((l) => `- ${l}`).join('\n'); break;
            case 'ol':
                out = (sel || 'item').split('\n').map((l, i) => `${i + 1}. ${l}`).join('\n'); break;
        }

        ed.setRangeText(out, start, end, 'end');
        if (caret !== null) ed.selectionStart = ed.selectionEnd = start + caret;
        ed.focus();
        state.dirty = true;
        status('Unsaved changes', 'saving');
        schedulePreview();
    }

    async function saveChapter(chapterId) {
        const ed = $('#editor');
        if (!ed) return;
        status('Saving…', 'saving');
        const res = await API.updateChapter(chapterId, { body: ed.value });
        if (!res.ok) {
            status('Save failed', 'error');
            fail(res, 'Could not save');
            return;
        }
        state.dirty = false;
        state.chapter = res.data.chapter;
        status('Saved', 'saved');
        toast('Chapter saved', 'ok');
    }

    function chapterModal(bookId, existing) {
        const c = existing || {};
        const kinds = ['cover', 'toc', 'intro', 'chapter', 'appendix', 'outro'];
        openModal(existing ? 'Chapter details' : 'New chapter', `
            <div class="field">
              <span class="field-label">Title *</span>
              <input type="text" id="f-title" value="${esc(c.title || '')}"${dirAttr(c.title)}>
            </div>
            <div class="field-row">
              <div class="field"><span class="field-label">English title</span>
                <input type="text" id="f-titleEn" value="${esc(c.titleEn || '')}" dir="ltr"></div>
              <div class="field"><span class="field-label">French title</span>
                <input type="text" id="f-titleFr" value="${esc(c.titleFr || '')}" dir="ltr"></div>
            </div>
            <div class="field-row">
              <div class="field"><span class="field-label">Kind</span>
                <select id="f-kind">${kinds.map((k) =>
                    `<option value="${k}"${(c.kind || 'chapter') === k ? ' selected' : ''}>${k}</option>`
                ).join('')}</select></div>
              <div class="field"><span class="field-label">Chapter number</span>
                <input type="number" id="f-index" value="${esc(String(c.index || ''))}" min="1"
                       placeholder="auto">
                <span class="field-help">Only for kind = chapter.</span></div>
            </div>
            ${existing ? `
              <div class="field"><span class="field-label">Filename</span>
                <input type="text" id="f-filename" value="${esc(c.filename || '')}" dir="ltr">
                <span class="field-help">Must stay unique inside the book.</span></div>` : ''}
            <div class="field">
              <span class="field-label">Summary</span>
              <textarea id="f-summary" rows="3"${dirAttr(c.summary)}>${esc(c.summary || '')}</textarea>
            </div>
            <div class="field">
              <span class="field-label">Status</span>
              <select id="f-status">
                <option value="draft"${c.status !== 'published' ? ' selected' : ''}>Draft</option>
                <option value="published"${c.status === 'published' ? ' selected' : ''}>Published</option>
              </select>
            </div>
        `, [
            { label: 'Cancel', class: 'btn-ghost', action: closeModal },
            {
                label: existing ? 'Save details' : 'Create chapter',
                class: 'btn-primary',
                action: async (btn) => {
                    const payload = {
                        title: $('#f-title').value.trim(),
                        titleEn: $('#f-titleEn').value.trim(),
                        titleFr: $('#f-titleFr').value.trim(),
                        kind: $('#f-kind').value,
                        summary: $('#f-summary').value.trim(),
                        status: $('#f-status').value
                    };
                    const idx = Number($('#f-index').value);
                    if (idx) payload.index = idx;
                    if (existing && $('#f-filename')) payload.filename = $('#f-filename').value.trim();
                    if (!payload.title) { toast('A title is required', 'error'); return; }

                    btn.disabled = true;
                    const res = existing
                        ? await API.updateChapter(existing.id, payload)
                        : await API.createChapter(bookId, payload);
                    btn.disabled = false;

                    if (!res.ok) return fail(res, 'Could not save the chapter');
                    closeModal();
                    toast(existing ? 'Details saved' : 'Chapter created', 'ok');

                    const holder = $(`[data-book-children="${CSS.escape(bookId)}"]`);
                    if (holder) {
                        const parent = holder.closest('.tree-children[data-children]');
                        if (parent) delete parent.dataset.loaded;
                    }
                    await loadContentTree();
                    selectChapter(existing ? existing.id : res.data.chapter.id);
                }
            }
        ]);
    }

    function confirmDeleteChapter(c) {
        openModal('Delete chapter', `
            <div class="alert alert-error">
              <strong>${esc(c.title || c.filename)}</strong> and its ${c.words || 0}
              words will be removed, along with its revision history.
            </div>
            <p class="muted small">Consider unpublishing instead if you may want it back.</p>
        `, [
            { label: 'Cancel', class: 'btn-ghost', action: closeModal },
            {
                label: 'Delete chapter',
                class: 'btn-danger',
                action: async (btn) => {
                    btn.disabled = true;
                    const res = await API.deleteChapter(c.id);
                    btn.disabled = false;
                    if (!res.ok) return fail(res, 'Could not delete the chapter');
                    closeModal();
                    toast('Chapter deleted', 'ok');
                    state.chapter = null;
                    state.dirty = false;
                    $('#content-detail').innerHTML =
                        '<div class="empty-state"><div class="empty-mark">▦</div><p>Chapter deleted.</p></div>';
                    const holder = $(`[data-book-children="${CSS.escape(c.bookId)}"]`);
                    if (holder) {
                        const parent = holder.closest('.tree-children[data-children]');
                        if (parent) delete parent.dataset.loaded;
                    }
                    loadContentTree();
                }
            }
        ]);
    }

    async function revisionsModal(chapterId) {
        openModal('Revision history', '<p class="muted">Loading…</p>', [
            { label: 'Close', class: 'btn-ghost', action: closeModal }
        ]);

        const res = await API.revisions(chapterId);
        if (!res.ok) { fail(res, 'Could not load history'); return; }

        const revs = res.data.revisions || [];
        $('#modal-body').innerHTML = revs.length ? `
            <p class="muted small">
              A snapshot is taken automatically before each change to the text.
              The newest 20 are kept.
            </p>
            <div class="data-list">
              ${revs.map((r) => `
                <div class="data-row">
                  <div class="data-main">
                    <div class="data-title"${dirAttr(r.title)}>${esc(r.title || 'Untitled')}</div>
                    <div class="data-meta">${r.words} words · ${esc(fmtDate(r.createdAt))}</div>
                  </div>
                  <div class="data-actions">
                    <button class="btn btn-outline btn-sm" data-restore="${esc(r.id)}">Restore</button>
                  </div>
                </div>`).join('')}
            </div>`
            : '<p class="muted">No revisions yet — this chapter has not been edited since it was created.</p>';

        $('#modal-body').addEventListener('click', async (e) => {
            const btn = e.target.closest('[data-restore]');
            if (!btn) return;
            if (!confirm('Restore this version? The current text is snapshotted first.')) return;
            btn.disabled = true;
            const r = await API.restoreRevision(btn.dataset.restore);
            if (!r.ok) { btn.disabled = false; return fail(r, 'Could not restore'); }
            closeModal();
            toast('Revision restored', 'ok');
            selectChapter(chapterId);
        });
    }

    /* ============================== pages ============================= */

    async function loadPages() {
        const res = await API.listPages();
        if (!res.ok) { fail(res, 'Could not load pages'); return; }

        const pages = res.data.pages || [];
        const tree = $('#pages-tree');

        if (!pages.length) {
            tree.innerHTML = `
                <div class="empty-state">
                  <div class="empty-mark">▣</div>
                  <p>No pages yet.</p>
                </div>`;
            return;
        }

        tree.innerHTML = pages.map((p) => `
            <button class="tree-row" data-page="${esc(p.id)}">
              <span class="tree-label"${dirAttr(p.title)}>${esc(p.title)}</span>
              <span class="tree-badge">${p.status === 'published' ? '●' : '○'}</span>
            </button>`).join('');

        tree.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-page]');
            if (btn) selectPage(btn.dataset.page);
        });
    }

    async function selectPage(pageId) {
        const res = await API.getPage(pageId);
        if (!res.ok) { fail(res, 'Could not load that page'); return; }

        const p = res.data.page;
        state.page = p;
        state.dirty = false;

        $$('#pages-tree .tree-row').forEach((r) =>
            r.classList.toggle('is-selected', r.dataset.page === p.id));

        $('#pages-detail').innerHTML = `
            <div class="detail-head">
              <div>
                <div class="detail-title"${dirAttr(p.title)}>${esc(p.title)}</div>
                <div class="detail-path">/${esc(p.slug)} · layout: ${esc(p.layout)}${
                    p.noindex ? ' · noindex' : ''}</div>
              </div>
              <div class="detail-actions">
                <span class="chip chip-${esc(p.status)}">${esc(p.status)}</span>
                <button class="btn btn-outline btn-sm" id="btn-edit-page">Details</button>
                <button class="btn btn-danger btn-sm" id="btn-delete-page">Delete</button>
              </div>
            </div>

            <div class="editor-toolbar">
              <button class="tool-btn" data-md="h2">H2</button>
              <button class="tool-btn" data-md="h3">H3</button>
              <span class="tool-sep"></span>
              <button class="tool-btn" data-md="bold"><b>B</b></button>
              <button class="tool-btn" data-md="italic"><i>I</i></button>
              <button class="tool-btn" data-md="ul">• List</button>
              <button class="tool-btn" data-md="link">🔗</button>
              <span class="tool-spacer"></span>
              <button class="tool-btn" id="btn-toggle-preview">Preview</button>
            </div>

            <div class="editor-split${state.splitPreview ? ' is-split' : ''}">
              <textarea class="editor-area" id="editor"${
                  dirAttr(p.body)} spellcheck="false">${esc(p.body || '')}</textarea>
              ${state.splitPreview ? '<div class="preview-pane prose" id="preview"></div>' : ''}
            </div>

            <div class="editor-foot">
              <span class="muted small">
                Reachable at <code>/api/content/pages/${esc(p.slug)}</code> once published.
              </span>
              <span>
                <button class="btn btn-sm" id="btn-toggle-page-status">
                  ${p.status === 'published' ? 'Unpublish' : 'Publish'}
                </button>
                <button class="btn btn-primary btn-sm" id="btn-save-page">Save (⌘S)</button>
              </span>
            </div>`;

        const editor = $('#editor');
        editor.addEventListener('input', () => {
            state.dirty = true;
            status('Unsaved changes', 'saving');
            schedulePreview();
        });

        $$('.tool-btn[data-md]').forEach((b) =>
            b.addEventListener('click', () => applyMd(b.dataset.md)));

        $('#btn-toggle-preview').addEventListener('click', () => {
            state.splitPreview = !state.splitPreview;
            selectPage(pageId);
        });

        $('#btn-save-page').addEventListener('click', async () => {
            status('Saving…', 'saving');
            const r = await API.updatePage(p.id, { body: editor.value });
            if (!r.ok) { status('Save failed', 'error'); return fail(r, 'Could not save'); }
            state.dirty = false;
            status('Saved', 'saved');
            toast('Page saved', 'ok');
        });

        $('#btn-toggle-page-status').addEventListener('click', async () => {
            const next = p.status === 'published' ? 'draft' : 'published';
            const r = await API.updatePage(p.id, { status: next });
            if (!r.ok) return fail(r, 'Could not change the status');
            toast(`Page ${next === 'published' ? 'published' : 'unpublished'}`, 'ok');
            await loadPages();
            selectPage(pageId);
        });

        $('#btn-edit-page').addEventListener('click', () => pageModal(p));
        $('#btn-delete-page').addEventListener('click', () => {
            openModal('Delete page', `
                <div class="alert alert-error">
                  <strong>${esc(p.title)}</strong> (/${esc(p.slug)}) will be removed.
                </div>`, [
                { label: 'Cancel', class: 'btn-ghost', action: closeModal },
                {
                    label: 'Delete page',
                    class: 'btn-danger',
                    action: async (btn) => {
                        btn.disabled = true;
                        const r = await API.deletePage(p.id);
                        btn.disabled = false;
                        if (!r.ok) return fail(r, 'Could not delete the page');
                        closeModal();
                        toast('Page deleted', 'ok');
                        state.dirty = false;
                        $('#pages-detail').innerHTML =
                            '<div class="empty-state"><div class="empty-mark">▣</div><p>Page deleted.</p></div>';
                        loadPages();
                    }
                }
            ]);
        });

        if (state.splitPreview) renderPreview();
    }

    function pageModal(existing) {
        const p = existing || {};
        openModal(existing ? 'Page details' : 'New page', `
            <div class="field">
              <span class="field-label">Title *</span>
              <input type="text" id="f-title" value="${esc(p.title || '')}"${dirAttr(p.title)}>
            </div>
            <div class="field-row">
              <div class="field"><span class="field-label">English title</span>
                <input type="text" id="f-titleEn" value="${esc(p.titleEn || '')}" dir="ltr"></div>
              <div class="field"><span class="field-label">French title</span>
                <input type="text" id="f-titleFr" value="${esc(p.titleFr || '')}" dir="ltr"></div>
            </div>
            <div class="field">
              <span class="field-label">Slug</span>
              <input type="text" id="f-slug" value="${esc(p.slug || '')}" dir="ltr" placeholder="about">
              <span class="field-help">
                The path the page answers on. <code>api</code>, <code>admin</code>,
                <code>books</code> and other site paths are reserved.
              </span>
            </div>
            <div class="field">
              <span class="field-label">Meta description</span>
              <textarea id="f-description" rows="2">${esc(p.description || '')}</textarea>
              <span class="field-help">Used for search results and link previews.</span>
            </div>
            <div class="field-row">
              <div class="field"><span class="field-label">Layout</span>
                <select id="f-layout">
                  <option value="page"${(p.layout || 'page') === 'page' ? ' selected' : ''}>Page (narrow)</option>
                  <option value="wide"${p.layout === 'wide' ? ' selected' : ''}>Wide</option>
                  <option value="bare"${p.layout === 'bare' ? ' selected' : ''}>Bare (no chrome)</option>
                </select></div>
              <div class="field"><span class="field-label">Status</span>
                <select id="f-status">
                  <option value="draft"${p.status !== 'published' ? ' selected' : ''}>Draft</option>
                  <option value="published"${p.status === 'published' ? ' selected' : ''}>Published</option>
                </select></div>
            </div>
            <div class="field-row">
              <div class="field"><span class="field-label">Navigation label</span>
                <input type="text" id="f-navLabel" value="${esc(p.navLabel || '')}">
                <span class="field-help">Leave empty to keep it out of the nav.</span></div>
              <div class="field"><span class="field-label">Navigation position</span>
                <input type="number" id="f-navPosition" value="${esc(String(p.navPosition || 0))}"></div>
            </div>
            <div class="field">
              <label style="display:flex;align-items:center;gap:.5rem;font-size:.88rem">
                <input type="checkbox" id="f-noindex"${p.noindex ? ' checked' : ''}>
                Ask search engines not to index this page
              </label>
            </div>
        `, [
            { label: 'Cancel', class: 'btn-ghost', action: closeModal },
            {
                label: existing ? 'Save details' : 'Create page',
                class: 'btn-primary',
                action: async (btn) => {
                    const payload = {
                        title: $('#f-title').value.trim(),
                        titleEn: $('#f-titleEn').value.trim(),
                        titleFr: $('#f-titleFr').value.trim(),
                        slug: $('#f-slug').value.trim(),
                        description: $('#f-description').value.trim(),
                        layout: $('#f-layout').value,
                        status: $('#f-status').value,
                        navLabel: $('#f-navLabel').value.trim(),
                        navPosition: Number($('#f-navPosition').value) || 0,
                        noindex: $('#f-noindex').checked
                    };
                    if (!payload.title) { toast('A title is required', 'error'); return; }

                    btn.disabled = true;
                    const res = existing
                        ? await API.updatePage(existing.id, payload)
                        : await API.createPage(payload);
                    btn.disabled = false;

                    if (!res.ok) return fail(res, 'Could not save the page');
                    closeModal();
                    toast(existing ? 'Page saved' : 'Page created', 'ok');
                    await loadPages();
                    selectPage(existing ? existing.id : res.data.page.id);
                }
            }
        ]);
    }

    /* =============================== staff ============================ */

    async function loadStaff() {
        const res = await API.listAdmins();
        if (!res.ok) { fail(res, 'Could not load staff'); return; }

        const admins = res.data.admins || [];
        $('#staff-list').innerHTML = `<div class="data-list">${admins.map((a) => `
            <div class="data-row">
              <div class="data-main">
                <div class="data-title">
                  ${esc(a.name || a.username)}
                  <span class="chip chip-${esc(a.role)}">${esc(a.role)}</span>
                  ${!a.active ? '<span class="chip chip-warn">suspended</span>' : ''}
                  ${a.mustChangePassword ? '<span class="chip chip-warn">must change password</span>' : ''}
                  ${a.lockedUntil ? '<span class="chip chip-warn">locked</span>' : ''}
                </div>
                <div class="data-meta">
                  <code>${esc(a.username)}</code>${a.email ? ' · ' + esc(a.email) : ''} ·
                  last seen ${esc(fmtDate(a.lastLogin))}
                </div>
              </div>
              <div class="data-actions">
                ${a.id === state.admin.id
                    ? '<span class="muted small">you</span>'
                    : `<button class="btn btn-outline btn-sm" data-reset="${esc(a.id)}">Reset password</button>
                       <button class="btn btn-ghost btn-sm" data-toggle="${esc(a.id)}"
                               data-active="${a.active ? '1' : '0'}">
                         ${a.active ? 'Suspend' : 'Reactivate'}
                       </button>
                       <button class="btn btn-danger btn-sm" data-remove="${esc(a.id)}">Delete</button>`}
              </div>
            </div>`).join('')}</div>`;

        $('#staff-list').addEventListener('click', async (e) => {
            const reset = e.target.closest('[data-reset]');
            if (reset) {
                if (!confirm('Generate a new temporary password for this account?')) return;
                const r = await API.updateAdmin(reset.dataset.reset, { resetPassword: true });
                if (!r.ok) return fail(r, 'Could not reset the password');
                showCredentials('Temporary password', r.data.temporaryPassword);
                loadStaff();
                return;
            }

            const toggle = e.target.closest('[data-toggle]');
            if (toggle) {
                const makeActive = toggle.dataset.active !== '1';
                const r = await API.updateAdmin(toggle.dataset.toggle, { active: makeActive });
                if (!r.ok) return fail(r, 'Could not update the account');
                toast(makeActive ? 'Account reactivated' : 'Account suspended', 'ok');
                loadStaff();
                return;
            }

            const remove = e.target.closest('[data-remove]');
            if (remove) {
                if (!confirm('Delete this account permanently?')) return;
                const r = await API.deleteAdmin(remove.dataset.remove);
                if (!r.ok) return fail(r, 'Could not delete the account');
                toast('Account deleted', 'ok');
                loadStaff();
            }
        });
    }

    function adminModal() {
        openModal('New staff account', `
            <div class="field">
              <span class="field-label">Username *</span>
              <input type="text" id="f-username" dir="ltr" autocapitalize="none" spellcheck="false">
              <span class="field-help">3–32 characters: letters, digits, dot, dash, underscore.</span>
            </div>
            <div class="field">
              <span class="field-label">Display name</span>
              <input type="text" id="f-name">
            </div>
            <div class="field">
              <span class="field-label">Email</span>
              <input type="email" id="f-email" dir="ltr">
            </div>
            <div class="field">
              <span class="field-label">Role</span>
              <select id="f-role">
                <option value="editor" selected>Editor — write and publish content</option>
                <option value="admin">Admin — everything, including staff</option>
              </select>
            </div>
            <div class="alert alert-warn">
              A temporary password is generated and shown once. The account must
              replace it at first sign-in.
            </div>
        `, [
            { label: 'Cancel', class: 'btn-ghost', action: closeModal },
            {
                label: 'Create account',
                class: 'btn-primary',
                action: async (btn) => {
                    const payload = {
                        username: $('#f-username').value.trim(),
                        name: $('#f-name').value.trim(),
                        email: $('#f-email').value.trim(),
                        role: $('#f-role').value
                    };
                    if (!payload.username) { toast('A username is required', 'error'); return; }

                    btn.disabled = true;
                    const res = await API.createAdmin(payload);
                    btn.disabled = false;

                    if (!res.ok) return fail(res, 'Could not create the account');
                    showCredentials(
                        `Account "${payload.username}" created`,
                        res.data.temporaryPassword
                    );
                    loadStaff();
                }
            }
        ]);
    }

    function showCredentials(title, password) {
        openModal(title, `
            <p>Copy this now — it is not stored anywhere and cannot be shown again.</p>
            <div class="credential-box" id="cred-value">${esc(password)}</div>
            <p class="muted small" style="margin-top:.8rem">
              Send it over a channel the recipient already trusts. They will be
              asked to replace it the moment they sign in.
            </p>
        `, [
            {
                label: 'Copy',
                class: 'btn-outline',
                action: async () => {
                    try {
                        await navigator.clipboard.writeText(password);
                        toast('Copied to clipboard', 'ok');
                    } catch (e) {
                        toast('Copy failed — select the text manually', 'error');
                    }
                }
            },
            { label: 'Done', class: 'btn-primary', action: closeModal }
        ]);
    }

    /* =============================== audit ============================ */

    async function loadAudit() {
        const res = await API.audit(150);
        if (!res.ok) { fail(res, 'Could not load the activity log'); return; }

        const entries = res.data.entries || [];
        $('#audit-list').innerHTML = entries.length
            ? `<div class="data-list">${entries.map((e) => `
                <div class="data-row">
                  <div class="data-main">
                    <div class="data-title">
                      <span class="audit-action">${esc(e.action)}</span>
                      ${e.entity ? `<span class="muted small"> on ${esc(e.entity)}</span>` : ''}
                    </div>
                    <div class="data-meta">
                      ${esc(e.actor || 'system')} · ${esc(fmtDate(e.createdAt))}
                      ${e.detail ? ' · ' + esc(JSON.stringify(e.detail).slice(0, 120)) : ''}
                    </div>
                  </div>
                </div>`).join('')}</div>`
            : '<p class="muted">No activity recorded yet.</p>';
    }

    /* =========================== import/export ======================== */

    async function doExport() {
        const el = $('#export-status');
        el.textContent = 'Preparing export…';
        const res = await API.exportContent();
        if (!res.ok) { el.textContent = ''; return fail(res, 'Export failed'); }

        const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `metax-content-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        // Revoke on the next tick — revoking synchronously can cancel the
        // download in some browsers.
        setTimeout(() => URL.revokeObjectURL(url), 1000);

        el.textContent = `Exported ${res.data.fileCount} file(s).`;
        toast('Export downloaded', 'ok');
    }

    async function doImport(e) {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        e.target.value = '';

        const el = $('#export-status');
        el.textContent = 'Reading file…';

        let parsed;
        try {
            parsed = JSON.parse(await file.text());
        } catch (err) {
            el.textContent = '';
            return toast('That file is not valid JSON', 'error');
        }

        const files = parsed.files || parsed;
        if (!files || typeof files !== 'object') {
            el.textContent = '';
            return toast('No "files" object found in that export', 'error');
        }

        const overwrite = confirm(
            `Import ${Object.keys(files).length} file(s).\n\n` +
            'OK  — overwrite anything that already exists\n' +
            'Cancel — keep existing rows, add only what is new'
        );

        el.textContent = 'Importing…';
        const res = await API.importContent(files, overwrite);
        if (!res.ok) { el.textContent = ''; return fail(res, 'Import failed'); }

        const r = res.data.imported;
        el.textContent = `Imported ${r.series} series, ${r.books} books, ` +
                         `${r.chapters} chapters, ${r.pages} pages (${r.skipped} skipped).`;
        toast('Import complete', 'ok');
        loadContentTree();
    }

    /* =============================== modal ============================ */

    function openModal(title, bodyHtml, buttons) {
        $('#modal-title').textContent = title;
        $('#modal-body').innerHTML = bodyHtml;

        const foot = $('#modal-foot');
        foot.innerHTML = '';
        (buttons || []).forEach((b) => {
            const el = document.createElement('button');
            el.className = 'btn ' + (b.class || '');
            el.textContent = b.label;
            el.addEventListener('click', () => b.action(el));
            foot.appendChild(el);
        });

        $('#modal-backdrop').hidden = false;
        const first = $('#modal-body input, #modal-body textarea, #modal-body select');
        if (first) setTimeout(() => first.focus(), 60);
    }

    function closeModal() {
        $('#modal-backdrop').hidden = true;
        $('#modal-body').innerHTML = '';
        $('#modal-foot').innerHTML = '';
    }

    /* ================================ go ============================== */

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }

    global.AdminUI = { state, toast, switchView };
})(window);
