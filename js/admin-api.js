/* ===================================================================
   js/admin-api.js — typed client for the /api/admin/* surface
   -------------------------------------------------------------------
   Kept separate from js/api.js because the two speak to different
   identities: js/api.js carries the reader's `metax_session` cookie,
   this file carries the staff `metax_admin` cookie. Loading one does
   not authenticate the other.

   Every method resolves — never rejects — to { ok, status, data }.
   A CMS that throws on a flaky network is a CMS that loses an edit.
   =================================================================== */

(function (global) {
    'use strict';

    function resolveBase() {
        // An explicit override wins, so the editor can be pointed at a
        // local `wrangler dev` while served from any origin.
        try {
            const stored = localStorage.getItem('omega_api_base');
            if (stored) return stored.replace(/\/+$/, '');
        } catch (e) { /* private mode */ }

        if (global.OMEGA_API_BASE) return String(global.OMEGA_API_BASE).replace(/\/+$/, '');

        const host = location.hostname;
        if (host === 'metax.academy' || host.endsWith('.metax.academy')) {
            return 'https://api.metax.academy';
        }
        // Same-origin fallback: works behind the /api/* proxy in _redirects.
        return '';
    }

    const BASE = resolveBase();
    const TOKEN_KEY = 'omega_admin_token';

    /* -------------------------------- token --------------------------- */

    function getToken() {
        try { return sessionStorage.getItem(TOKEN_KEY) || null; } catch (e) { return null; }
    }

    // sessionStorage, not localStorage: an 8-hour staff session should
    // not outlive the browser tab it was opened in.
    function setToken(token) {
        try {
            if (token) sessionStorage.setItem(TOKEN_KEY, token);
            else sessionStorage.removeItem(TOKEN_KEY);
        } catch (e) { /* ignore */ }
    }

    /* ------------------------------ transport ------------------------- */

    /**
     * The single fetch wrapper.
     *
     * Bearer token as well as the cookie: Safari's ITP and any
     * third-party-cookie blocking will drop a SameSite=None cookie sent
     * from books.metax.academy to api.metax.academy, and without the
     * fallback the CMS becomes unusable in exactly those browsers.
     */
    async function call(path, options = {}) {
        const url = BASE + path;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), options.timeout || 20000);

        const headers = Object.assign({}, options.headers);
        if (options.body !== undefined && !headers['Content-Type']) {
            headers['Content-Type'] = 'application/json';
        }
        const token = getToken();
        if (token) headers.Authorization = 'Bearer ' + token;

        try {
            const res = await fetch(url, {
                method: options.method || 'GET',
                headers,
                credentials: 'include',
                signal: controller.signal,
                body: options.body !== undefined ? JSON.stringify(options.body) : undefined
            });

            let data = null;
            const type = res.headers.get('Content-Type') || '';
            if (type.includes('application/json')) {
                try { data = await res.json(); } catch (e) { data = null; }
            } else {
                try { data = { text: await res.text() }; } catch (e) { data = null; }
            }

            return { ok: res.ok, status: res.status, data: data || {} };
        } catch (err) {
            const aborted = err && err.name === 'AbortError';
            return {
                ok: false,
                status: 0,
                data: { error: aborted ? 'Request timed out' : 'Network error — is the API reachable?' }
            };
        } finally {
            clearTimeout(timeout);
        }
    }

    /* --------------------------------- auth --------------------------- */

    async function login(username, password) {
        const res = await call('/api/admin/login', {
            method: 'POST',
            body: { username, password }
        });
        if (res.ok && res.data.token) setToken(res.data.token);
        return res;
    }

    async function logout() {
        const res = await call('/api/admin/logout', { method: 'POST' });
        setToken(null);
        return res;
    }

    function me() {
        return call('/api/admin/me');
    }

    async function changePassword(currentPassword, newPassword) {
        const res = await call('/api/admin/password', {
            method: 'POST',
            body: { currentPassword, newPassword }
        });
        if (res.ok && res.data.token) setToken(res.data.token);
        return res;
    }

    /* ------------------------------- surface -------------------------- */

    global.AdminAPI = {
        base: BASE,

        // auth
        login, logout, me, changePassword,
        token: getToken,
        clearToken: () => setToken(null),

        // dashboard
        stats: () => call('/api/admin/stats'),
        audit: (limit = 100) => call(`/api/admin/audit?limit=${limit}`),
        preview: (markdown) => call('/api/admin/preview', { method: 'POST', body: { markdown } }),

        // series
        listSeries: () => call('/api/admin/series'),
        getSeries: (id) => call(`/api/admin/series/${encodeURIComponent(id)}`),
        createSeries: (data) => call('/api/admin/series', { method: 'POST', body: data }),
        updateSeries: (id, data) =>
            call(`/api/admin/series/${encodeURIComponent(id)}`, { method: 'PUT', body: data }),
        deleteSeries: (id, confirm) =>
            call(`/api/admin/series/${encodeURIComponent(id)}?confirm=${encodeURIComponent(confirm || '')}`,
                { method: 'DELETE' }),

        // books
        createBook: (seriesId, data) =>
            call(`/api/admin/series/${encodeURIComponent(seriesId)}/books`, { method: 'POST', body: data }),
        getBook: (id) => call(`/api/admin/books/${encodeURIComponent(id)}`),
        updateBook: (id, data) =>
            call(`/api/admin/books/${encodeURIComponent(id)}`, { method: 'PUT', body: data }),
        deleteBook: (id, confirm) =>
            call(`/api/admin/books/${encodeURIComponent(id)}?confirm=${encodeURIComponent(confirm || '')}`,
                { method: 'DELETE' }),

        // chapters
        listChapters: (bookId) => call(`/api/admin/books/${encodeURIComponent(bookId)}/chapters`),
        getChapter: (id, render) =>
            call(`/api/admin/chapters/${encodeURIComponent(id)}${render ? '?render=1' : ''}`),
        createChapter: (bookId, data) =>
            call(`/api/admin/books/${encodeURIComponent(bookId)}/chapters`, { method: 'POST', body: data }),
        updateChapter: (id, data) =>
            call(`/api/admin/chapters/${encodeURIComponent(id)}`, { method: 'PUT', body: data }),
        deleteChapter: (id) =>
            call(`/api/admin/chapters/${encodeURIComponent(id)}`, { method: 'DELETE' }),
        reorderChapters: (bookId, order) =>
            call(`/api/admin/books/${encodeURIComponent(bookId)}/reorder`, { method: 'POST', body: { order } }),

        // revisions
        revisions: (chapterId) => call(`/api/admin/chapters/${encodeURIComponent(chapterId)}/revisions`),
        restoreRevision: (revisionId) =>
            call(`/api/admin/revisions/${encodeURIComponent(revisionId)}/restore`, { method: 'POST' }),

        // pages
        listPages: () => call('/api/admin/pages'),
        getPage: (id) => call(`/api/admin/pages/${encodeURIComponent(id)}`),
        createPage: (data) => call('/api/admin/pages', { method: 'POST', body: data }),
        updatePage: (id, data) =>
            call(`/api/admin/pages/${encodeURIComponent(id)}`, { method: 'PUT', body: data }),
        deletePage: (id) => call(`/api/admin/pages/${encodeURIComponent(id)}`, { method: 'DELETE' }),

        // staff
        listAdmins: () => call('/api/admin/users'),
        createAdmin: (data) => call('/api/admin/users', { method: 'POST', body: data }),
        updateAdmin: (id, data) =>
            call(`/api/admin/users/${encodeURIComponent(id)}`, { method: 'PUT', body: data }),
        deleteAdmin: (id) => call(`/api/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE' }),

        // import / export
        exportContent: () => call('/api/admin/export', { timeout: 60000 }),
        importContent: (files, overwrite) =>
            call('/api/admin/import', { method: 'POST', body: { files, overwrite }, timeout: 60000 }),

        call
    };
})(window);
