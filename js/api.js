/* ===================================================================
   Meta-Ω Library — cloud client  (window.OmegaAPI)
   -------------------------------------------------------------------
   Talks to the Cloudflare Worker at api.metax.academy.

   The site is a static library first: everything here is *additive*.
   If the Worker is unreachable, not deployed, or the reader never signs
   in, every call fails soft and the library keeps working entirely from
   IndexedDB. Nothing in this file is allowed to throw into the UI.

   What signing in buys the reader
   -------------------------------
     • unlocks follow them across devices and survive a cleared browser
     • reading progress, notes and bookmarks are backed up
     • referrals are counted server-side, so the affiliate gate is real
     • Markdown uploads and a personal <name>.metax.academy page

   Configuration
   -------------
   Override the endpoint by defining `window.OMEGA_API_BASE` before this
   script, or by setting `localStorage.omega_api_base` (handy for
   pointing a local page at `wrangler dev` on :8787).
   =================================================================== */

(function () {
    'use strict';

    /* ------------------------------ endpoint ------------------------------ */

    function resolveBase() {
        try {
            const stored = localStorage.getItem('omega_api_base');
            if (stored) return stored.replace(/\/+$/, '');
        } catch (e) { /* private mode: ignore */ }

        if (window.OMEGA_API_BASE) return String(window.OMEGA_API_BASE).replace(/\/+$/, '');

        const host = location.hostname;
        // Deployed under the real domain → the Worker sits on api.<apex>.
        if (host === 'metax.academy' || host.endsWith('.metax.academy')) {
            return 'https://api.metax.academy';
        }
        // Anywhere else (file://, localhost, a preview sandbox) there is no
        // API to talk to unless one was configured explicitly.
        return '';
    }

    const BASE = resolveBase();
    const ENABLED = Boolean(BASE);

    /* ------------------------------- state ------------------------------- */

    let currentUser = null;          // { id, email, name, avatarUrl } | null
    let serverEntitlements = [];     // [{ bookId, mode, createdAt }]
    let serverSites = [];
    let meChecked = false;
    let reachable = ENABLED;         // flips false after a transport failure

    function emit(name, detail) {
        try {
            window.dispatchEvent(new CustomEvent(name, { detail }));
        } catch (e) { /* ancient browser: no events, no problem */ }
    }

    /* ------------------------------ transport ---------------------------- */

    /**
     * One fetch wrapper for the whole client.
     *
     * `credentials: 'include'` is essential: the session lives in a cookie
     * scoped to .metax.academy, and books.metax.academy → api.metax.academy
     * is a cross-site request, so the browser only attaches it when asked.
     *
     * Resolves to { ok, status, data } and never rejects.
     */
    async function call(path, options) {
        if (!ENABLED) return { ok: false, status: 0, data: { error: 'api-not-configured' } };
        const opts = options || {};

        const init = {
            method: opts.method || 'GET',
            credentials: 'include',
            headers: Object.assign({}, opts.headers || {})
        };

        if (opts.body !== undefined && opts.body !== null) {
            if (opts.body instanceof FormData || opts.body instanceof Blob) {
                init.body = opts.body;   // let the browser set Content-Type
            } else {
                init.headers['Content-Type'] = 'application/json';
                init.body = JSON.stringify(opts.body);
            }
        }

        // A hung API must not hang the reader's page.
        let timer = null;
        if (typeof AbortController === 'function') {
            const ctrl = new AbortController();
            init.signal = ctrl.signal;
            timer = setTimeout(() => ctrl.abort(), opts.timeout || 12000);
        }

        try {
            const res = await fetch(BASE + path, init);
            let data = null;
            const type = res.headers.get('Content-Type') || '';
            if (type.includes('application/json')) {
                data = await res.json().catch(() => null);
            } else {
                data = { text: await res.text().catch(() => '') };
            }
            reachable = true;

            // The session expired or was revoked: drop it locally too, so the
            // UI stops claiming the reader is signed in.
            if (res.status === 401 && currentUser) setUser(null);

            return { ok: res.ok, status: res.status, data: data || {} };
        } catch (err) {
            reachable = false;
            return { ok: false, status: 0, data: { error: String((err && err.message) || err) } };
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    function setUser(user, entitlements, sites) {
        const changed = (currentUser && currentUser.id) !== (user && user.id);
        currentUser = user || null;
        serverEntitlements = entitlements || [];
        serverSites = sites || [];
        if (changed) emit('omega:auth-change', { user: currentUser });
    }

    /* ------------------------------- session ----------------------------- */

    /** Ask the Worker who we are. Cached after the first successful answer. */
    async function me(force) {
        if (!ENABLED) return null;
        if (meChecked && !force) return currentUser;
        const res = await call('/api/auth/me');
        meChecked = true;
        if (res.ok && res.data && res.data.user) {
            setUser(res.data.user, res.data.entitlements, res.data.sites);
        } else {
            setUser(null);
        }
        return currentUser;
    }

    /** Send the reader to the provider. Returns false when unavailable. */
    function signIn(provider) {
        if (!ENABLED) return false;
        const p = provider === 'github' ? 'github' : 'google';
        // `next` brings them back to the page they were reading.
        const next = encodeURIComponent(location.href);
        location.href = `${BASE}/api/auth/${p}?next=${next}`;
        return true;
    }

    async function signOut() {
        const res = await call('/api/auth/logout', { method: 'POST' });
        setUser(null);
        meChecked = true;
        return res.ok;
    }

    function user() { return currentUser; }
    function signedIn() { return Boolean(currentUser); }

    /* ------------------------------ entitlements ------------------------- */

    /**
     * Merge the server's unlocks into IndexedDB.
     *
     * The server is authoritative once signed in — that is the whole point
     * of the feature. A reader who passed the quiz on their laptop should
     * find book 2 open on their phone.
     */
    async function pullEntitlements() {
        if (!signedIn()) return [];
        const res = await call('/api/entitlements');
        if (!res.ok) return [];
        serverEntitlements = (res.data && res.data.entitlements) || [];

        const DB = window.OmegaDB;
        if (DB) {
            for (const ent of serverEntitlements) {
                if (!ent || !ent.bookId) continue;
                try {
                    const existing = await DB.getUnlock(ent.bookId);
                    if (!existing) {
                        await DB.grantUnlock(ent.bookId, ent.mode || 'grant', {
                            source: 'cloud',
                            syncedAt: new Date().toISOString()
                        });
                        emit('omega:unlocked', { bookId: ent.bookId, mode: ent.mode, source: 'cloud' });
                    }
                } catch (e) { /* a single bad row must not stop the merge */ }
            }
        }
        return serverEntitlements;
    }

    function entitlements() { return serverEntitlements.slice(); }

    /**
     * Report a local unlock upward.
     *
     * Only quiz results are accepted by the server from a client claim —
     * purchases come from the signed Binance webhook and affiliate unlocks
     * from server-counted referrals. Sending the others anyway is harmless
     * and keeps this call simple; the Worker ignores what it cannot trust.
     */
    async function pushUnlock(bookId, mode, detail) {
        if (!signedIn() || !bookId) return false;
        const res = await call('/api/sync', {
            method: 'POST',
            body: { entitlements: [{ bookId, mode: mode || 'quiz', detail: detail || {} }] }
        });
        return res.ok;
    }

    /* --------------------------------- sync ------------------------------ */

    /** Back up the whole local database as one snapshot. */
    async function pushSnapshot() {
        if (!signedIn() || !window.OmegaDB) return { ok: false };
        let payload;
        try {
            payload = await window.OmegaDB.exportAll();
        } catch (e) {
            return { ok: false, error: 'export-failed' };
        }

        // Collect quiz-based unlocks so the server can mirror them.
        const claims = [];
        try {
            for (const row of (payload.unlocks || [])) {
                if (row && row.bookId && row.mode === 'quiz') {
                    claims.push({ bookId: row.bookId, mode: 'quiz', detail: row.evidence || {} });
                }
            }
        } catch (e) { /* ignore */ }

        const res = await call('/api/sync', { method: 'POST', body: { payload, entitlements: claims } });
        if (res.ok) emit('omega:sync', { direction: 'push', at: Date.now() });
        return { ok: res.ok, data: res.data };
    }

    /**
     * Fetch the newest snapshot. Restoring is left to the caller: silently
     * overwriting local reading state would be rude, so the account panel
     * asks first.
     */
    async function pullSnapshot() {
        if (!signedIn()) return null;
        const res = await call('/api/sync');
        if (!res.ok) return null;
        return res.data && res.data.snapshot ? res.data.snapshot : null;
    }

    async function restoreSnapshot(snapshot) {
        const snap = snapshot || (await pullSnapshot());
        if (!snap || !snap.payload || !window.OmegaDB) return false;
        try {
            await window.OmegaDB.importAll(snap.payload);
            emit('omega:sync', { direction: 'restore', at: Date.now() });
            return true;
        } catch (e) {
            return false;
        }
    }

    /* ------------------------------- referrals --------------------------- */

    async function referralCode() {
        if (!signedIn()) return null;
        const res = await call('/api/referrals/code', { method: 'POST' });
        return res.ok ? (res.data && res.data.code) || null : null;
    }

    /**
     * Credit whoever referred this visitor. Runs without a session: the
     * person arriving through a link has no account yet.
     */
    async function claimReferral(code, visitorId) {
        if (!ENABLED || !code) return { ok: false };
        const res = await call('/api/referrals/claim', {
            method: 'POST',
            body: { code, visitorId: visitorId || null }
        });
        return { ok: res.ok, reason: res.data && res.data.reason };
    }

    async function referralStats(need, bookId) {
        if (!signedIn()) return null;
        const qs = new URLSearchParams();
        if (need) qs.set('need', String(need));
        if (bookId) qs.set('bookId', String(bookId));
        const res = await call('/api/referrals' + (qs.toString() ? `?${qs}` : ''));
        return res.ok ? res.data : null;
    }

    /* --------------------------------- rate ------------------------------ */

    /**
     * BTC price by way of the Worker.
     *
     * Worth doing even though bitcoin.js can call Binance directly: from
     * many regions api.binance.com answers 451 with no CORS header, and the
     * Worker sidesteps both problems and caches the quote at the edge.
     */
    async function rate(symbol) {
        const res = await call(`/api/rate?symbol=${encodeURIComponent(symbol || 'BTCUSDT')}`);
        if (!res.ok || !res.data || res.data.price == null) return null;
        return { price: Number(res.data.price), at: res.data.at, source: res.data.source };
    }

    /* -------------------------------- uploads ---------------------------- */

    async function upload(file) {
        if (!signedIn() || !file) return { ok: false };
        const form = new FormData();
        form.append('file', file, file.name || 'note.md');
        const res = await call('/api/upload', { method: 'POST', body: form, timeout: 60000 });
        return { ok: res.ok, data: res.data };
    }

    async function files() {
        const res = await call('/api/files');
        return res.ok ? (res.data && res.data.files) || [] : [];
    }

    async function deleteFile(id) {
        const res = await call(`/api/files/${encodeURIComponent(id)}`, { method: 'DELETE' });
        return res.ok;
    }

    function fileUrl(id) {
        return ENABLED ? `${BASE}/api/files/${encodeURIComponent(id)}` : '';
    }

    /* --------------------------------- sites ----------------------------- */

    async function sites() {
        const res = await call('/api/sites');
        if (res.ok) serverSites = (res.data && res.data.sites) || [];
        return serverSites;
    }

    async function createSite(subdomain, name) {
        const res = await call('/api/sites', { method: 'POST', body: { subdomain, name } });
        return { ok: res.ok, data: res.data };
    }

    async function deleteSite(subdomain) {
        const res = await call(`/api/sites/${encodeURIComponent(subdomain)}`, { method: 'DELETE' });
        return res.ok;
    }

    /* ------------------------------- payments ---------------------------- */

    async function startPayment(bookId, amount, currency) {
        const res = await call('/api/binance-pay', {
            method: 'POST',
            body: { bookId, amount, currency: currency || 'USDT' }
        });
        return { ok: res.ok, data: res.data };
    }

    async function orders() {
        const res = await call('/api/orders');
        return res.ok ? (res.data && res.data.orders) || [] : [];
    }

    /* --------------------------------- GDPR ------------------------------ */

    /** Trigger the browser's own download of the export file. */
    function exportUrl() {
        return ENABLED ? `${BASE}/api/export` : '';
    }

    async function deleteAccount() {
        const res = await call('/api/account', { method: 'DELETE', body: { confirm: 'DELETE' } });
        if (res.ok) setUser(null);
        return { ok: res.ok, data: res.data };
    }

    /* -------------------------------- API keys --------------------------- */

    async function createKey(name) {
        const res = await call('/api/keys', { method: 'POST', body: { name } });
        return { ok: res.ok, data: res.data };
    }

    async function keys() {
        const res = await call('/api/keys');
        return res.ok ? (res.data && res.data.keys) || [] : [];
    }

    async function revokeKey(id) {
        const res = await call(`/api/keys/${encodeURIComponent(id)}`, { method: 'DELETE' });
        return res.ok;
    }

    async function health() {
        const res = await call('/api/health', { timeout: 6000 });
        return res.ok ? res.data : null;
    }

    /* --------------------------------- boot ------------------------------ */

    /**
     * Establish the session, merge cloud unlocks, and clean the OAuth
     * breadcrumb out of the address bar.
     */
    async function boot() {
        if (!ENABLED) return;

        const params = new URLSearchParams(location.search);
        const authFlag = params.get('auth');

        await me(true);

        if (signedIn()) {
            await pullEntitlements();
            // A fresh sign-in is the right moment to back up whatever this
            // device accumulated while anonymous.
            if (authFlag === 'ok') pushSnapshot();
        }

        if (authFlag) {
            params.delete('auth');
            params.delete('reason');
            const qs = params.toString();
            history.replaceState({}, '', location.pathname + (qs ? `?${qs}` : '') + location.hash);
            emit('omega:auth-result', { status: authFlag });
        }

        // Local unlocks earned later in the session ride up automatically.
        window.addEventListener('omega:unlocked', (e) => {
            const d = (e && e.detail) || {};
            if (d.source === 'cloud' || !d.bookId) return;
            pushUnlock(d.bookId, d.mode, d.evidence);
        });
    }

    window.OmegaAPI = {
        // capability flags — check these before showing cloud UI
        enabled: ENABLED,
        base: BASE,
        isReachable: () => reachable,
        // session
        boot, me, signIn, signOut, user, signedIn,
        // entitlements & sync
        pullEntitlements, entitlements, pushUnlock,
        pushSnapshot, pullSnapshot, restoreSnapshot,
        // referrals
        referralCode, claimReferral, referralStats,
        // market data
        rate,
        // files
        upload, files, deleteFile, fileUrl,
        // saas
        sites, createSite, deleteSite,
        // payments
        startPayment, orders,
        // gdpr
        exportUrl, deleteAccount,
        // api keys
        createKey, keys, revokeKey,
        // diagnostics
        health, call
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot, { once: true });
    } else {
        boot();
    }
})();
