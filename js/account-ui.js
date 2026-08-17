/* ===================================================================
   Meta-Ω Library — account UI  (window.OmegaAccountUI)
   -------------------------------------------------------------------
   The visible half of the cloud features: a sign-in button in the
   header and a panel behind it holding everything an account can do —
   backup, uploads, a personal subdomain, API keys, GDPR export and
   deletion.

   Design rule: when OmegaAPI is disabled (no Worker deployed, or the
   page is being served from somewhere without one) this module renders
   nothing at all. The library must never show a button that cannot work.
   =================================================================== */

(function () {
    'use strict';

    const API = () => window.OmegaAPI;
    const t = (k, v) => (window.I18N ? window.I18N.t(k, v) : k);

    let modal = null;
    let tab = 'account';
    let busy = false;

    /* ------------------------------- helpers ------------------------------ */

    function esc(s) {
        return String(s == null ? '' : s).replace(
            /[&<>"']/g,
            (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
        );
    }

    function toast(message, kind) {
        // Reuse the affiliate module's toast host so styling stays consistent.
        if (window.OmegaAffiliateUI && window.OmegaAffiliateUI.toast) {
            window.OmegaAffiliateUI.toast(message, kind);
            return;
        }
        let host = document.querySelector('.omega-toast-host');
        if (!host) {
            host = document.createElement('div');
            host.className = 'omega-toast-host';
            document.body.appendChild(host);
        }
        const el = document.createElement('div');
        el.className = `omega-toast${kind ? ` is-${kind}` : ''}`;
        el.textContent = message;
        host.appendChild(el);
        setTimeout(() => {
            el.classList.add('is-leaving');
            setTimeout(() => el.remove(), 320);
        }, 2600);
    }

    function fmtDate(value) {
        if (!value) return '—';
        const d = new Date(value);
        if (isNaN(d.getTime())) return '—';
        return window.I18N ? window.I18N.formatDate(d.getTime()) : d.toLocaleDateString();
    }

    function fmtSize(bytes) {
        const n = Number(bytes) || 0;
        if (n < 1024) return `${n} B`;
        if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
        return `${(n / 1024 / 1024).toFixed(1)} MB`;
    }

    /* ----------------------------- header button -------------------------- */

    /**
     * Put a sign-in / account control into the header.
     * Looks for an explicit `[data-omega-account]` slot first, then falls
     * back to sitting beside the theme toggle.
     */
    function mountButton() {
        const api = API();
        if (!api || !api.enabled) return;

        let slot = document.querySelector('[data-omega-account]');
        if (!slot) {
            const anchor = document.querySelector('#theme-toggle, [data-theme-toggle], .omega-header-actions');
            if (!anchor) return;
            slot = document.createElement('div');
            slot.setAttribute('data-omega-account', '');
            slot.className = 'omega-account-slot';
            const host = anchor.parentElement || anchor;
            host.insertBefore(slot, anchor);
        }

        renderButton(slot);
    }

    function renderButton(slot) {
        const api = API();
        const user = api.user();

        if (!user) {
            slot.innerHTML = `
                <button class="omega-btn omega-btn-ghost omega-btn-sm" data-acct-open
                        title="${esc(t('account.signIn'))}">
                    <iconify-icon icon="lucide:cloud" width="16"></iconify-icon>
                    <span class="omega-account-label">${esc(t('account.signIn'))}</span>
                </button>`;
            return;
        }

        const initial = esc((user.name || user.email || '?').trim().charAt(0).toUpperCase());
        const avatar = user.avatarUrl
            ? `<img src="${esc(user.avatarUrl)}" alt="" class="omega-avatar-img" referrerpolicy="no-referrer">`
            : `<span class="omega-avatar-initial">${initial}</span>`;

        slot.innerHTML = `
            <button class="omega-account-btn" data-acct-open
                    title="${esc(user.email || '')}">
                <span class="omega-avatar">${avatar}</span>
                <span class="omega-account-label">${esc((user.name || user.email || '').split(' ')[0])}</span>
            </button>`;
    }

    function refreshButtons() {
        document.querySelectorAll('[data-omega-account]').forEach(renderButton);
    }

    /* -------------------------------- modal ------------------------------- */

    function ensureModal() {
        if (modal) return modal;
        modal = document.createElement('div');
        modal.className = 'omega-modal';
        modal.id = 'acct-modal';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.innerHTML = `
            <div class="omega-modal-backdrop" data-acct-close></div>
            <div class="omega-modal-panel" role="document">
                <header class="omega-modal-head">
                    <div>
                        <p class="omega-modal-eyebrow" id="acct-eyebrow"></p>
                        <h2 class="omega-modal-title">${esc(t('account.title'))}</h2>
                    </div>
                    <button class="icon-btn" data-acct-close aria-label="${esc(t('common.close'))}">
                        <iconify-icon icon="lucide:x" width="18"></iconify-icon>
                    </button>
                </header>
                <div class="omega-modal-body" id="acct-body"></div>
            </div>`;
        document.body.appendChild(modal);

        modal.addEventListener('click', (e) => {
            if (e.target.closest('[data-acct-close]')) { close(); return; }
            handleClick(e);
        });
        modal.addEventListener('submit', handleSubmit);
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && modal.classList.contains('is-open')) close();
        });
        return modal;
    }

    async function open(which) {
        const api = API();
        if (!api || !api.enabled) return;
        ensureModal();
        tab = which || (api.signedIn() ? 'account' : 'signin');
        modal.classList.add('is-open');
        document.body.classList.add('omega-modal-open');
        await render();
    }

    function close() {
        if (modal) modal.classList.remove('is-open');
        document.body.classList.remove('omega-modal-open');
    }

    /* ------------------------------ rendering ----------------------------- */

    function body() { return modal && modal.querySelector('#acct-body'); }

    function spinner() {
        return `<div class="acct-loading"><iconify-icon icon="lucide:loader-2" width="22" class="acct-spin"></iconify-icon></div>`;
    }

    async function render() {
        const el = body();
        if (!el) return;
        const api = API();
        const user = api.user();
        const eyebrow = modal.querySelector('#acct-eyebrow');
        if (eyebrow) eyebrow.textContent = user ? (user.email || '') : t('account.eyebrow');

        if (!user) { el.innerHTML = signInMarkup(); return; }

        el.innerHTML = tabsMarkup() + spinner();
        const panel = await panelMarkup(tab);
        el.innerHTML = tabsMarkup() + panel;
    }

    function signInMarkup() {
        return `
            <div class="acct-signin">
                <p class="acct-lead">${esc(t('account.lead'))}</p>
                <ul class="acct-benefits">
                    <li><iconify-icon icon="lucide:smartphone" width="16"></iconify-icon>${esc(t('account.benefit.devices'))}</li>
                    <li><iconify-icon icon="lucide:shield-check" width="16"></iconify-icon>${esc(t('account.benefit.backup'))}</li>
                    <li><iconify-icon icon="lucide:users" width="16"></iconify-icon>${esc(t('account.benefit.referrals'))}</li>
                    <li><iconify-icon icon="lucide:globe" width="16"></iconify-icon>${esc(t('account.benefit.site'))}</li>
                </ul>
                <div class="acct-providers">
                    <button class="omega-btn omega-btn-primary omega-btn-block" data-acct-signin="google">
                        <iconify-icon icon="logos:google-icon" width="16"></iconify-icon>
                        ${esc(t('account.withGoogle'))}
                    </button>
                    <button class="omega-btn omega-btn-outline omega-btn-block" data-acct-signin="github">
                        <iconify-icon icon="lucide:github" width="16"></iconify-icon>
                        ${esc(t('account.withGithub'))}
                    </button>
                </div>
                <p class="acct-fineprint">${esc(t('account.privacy'))}</p>
            </div>`;
    }

    function tabsMarkup() {
        const tabs = [
            ['account', 'lucide:user', t('account.tab.account')],
            ['files', 'lucide:file-text', t('account.tab.files')],
            ['site', 'lucide:globe', t('account.tab.site')],
            ['keys', 'lucide:key', t('account.tab.keys')],
            ['data', 'lucide:database', t('account.tab.data')]
        ];
        return `<nav class="acct-tabs" role="tablist">${tabs.map(([id, icon, label]) => `
            <button class="acct-tab${tab === id ? ' is-active' : ''}" data-acct-tab="${id}"
                    role="tab" aria-selected="${tab === id}">
                <iconify-icon icon="${icon}" width="15"></iconify-icon>
                <span>${esc(label)}</span>
            </button>`).join('')}</nav>`;
    }

    async function panelMarkup(which) {
        try {
            if (which === 'files') return await filesPanel();
            if (which === 'site') return await sitePanel();
            if (which === 'keys') return await keysPanel();
            if (which === 'data') return await dataPanel();
            return await accountPanel();
        } catch (e) {
            return `<p class="acct-error">${esc(t('account.error'))}</p>`;
        }
    }

    /* --------------------------- panel: account --------------------------- */

    async function accountPanel() {
        const api = API();
        const user = api.user();
        const ents = api.entitlements();
        const stats = await api.referralStats();

        const unlockRows = ents.length
            ? ents.map((e) => {
                const book = window.LIBRARY && window.LIBRARY.getBook
                    ? window.LIBRARY.getBook(e.bookId)
                    : null;
                const title = book && window.I18N ? window.I18N.field(book, 'title') : e.bookId;
                return `<li><span>${esc(title)}</span><em>${esc(e.mode)}</em></li>`;
            }).join('')
            : `<li class="is-empty">${esc(t('account.noUnlocks'))}</li>`;

        return `
            <div class="acct-panel">
                <div class="acct-identity">
                    <div>
                        <strong>${esc(user.name || t('account.reader'))}</strong>
                        <span>${esc(user.email || '')}</span>
                    </div>
                    <button class="omega-btn omega-btn-ghost omega-btn-sm" data-acct-signout>
                        <iconify-icon icon="lucide:log-out" width="15"></iconify-icon>
                        ${esc(t('account.signOut'))}
                    </button>
                </div>

                <section class="acct-section">
                    <h3>${esc(t('account.unlocks'))}</h3>
                    <ul class="acct-list">${unlockRows}</ul>
                </section>

                <section class="acct-section">
                    <h3>${esc(t('account.referrals'))}</h3>
                    <p class="acct-stat">
                        <strong>${stats ? esc(String(stats.confirmed != null ? stats.confirmed : 0)) : '0'}</strong>
                        <span>${esc(t('account.referralsCounted'))}</span>
                    </p>
                    ${stats && stats.code ? `
                    <div class="acct-copyrow">
                        <input type="text" readonly value="${esc(stats.link || stats.code)}" id="acct-ref-link">
                        <button class="omega-btn omega-btn-outline omega-btn-sm" data-acct-copy="#acct-ref-link">
                            <iconify-icon icon="lucide:copy" width="15"></iconify-icon>
                        </button>
                    </div>` : `
                    <button class="omega-btn omega-btn-outline omega-btn-sm" data-acct-refcode>
                        ${esc(t('account.getCode'))}
                    </button>`}
                </section>

                <section class="acct-section">
                    <h3>${esc(t('account.backup'))}</h3>
                    <p class="acct-hint">${esc(t('account.backupHint'))}</p>
                    <div class="acct-actions">
                        <button class="omega-btn omega-btn-primary omega-btn-sm" data-acct-push>
                            <iconify-icon icon="lucide:cloud-upload" width="15"></iconify-icon>
                            ${esc(t('account.backupNow'))}
                        </button>
                        <button class="omega-btn omega-btn-outline omega-btn-sm" data-acct-restore>
                            <iconify-icon icon="lucide:cloud-download" width="15"></iconify-icon>
                            ${esc(t('account.restore'))}
                        </button>
                    </div>
                </section>
            </div>`;
    }

    /* ---------------------------- panel: files ---------------------------- */

    async function filesPanel() {
        const files = await API().files();
        const rows = files.length
            ? files.map((f) => `
                <li>
                    <div class="acct-file-meta">
                        <a href="${esc(API().fileUrl(f.id))}" target="_blank" rel="noopener">${esc(f.filename)}</a>
                        <span>${esc(fmtSize(f.size))} · ${esc(fmtDate(f.uploadedAt))}</span>
                    </div>
                    <button class="icon-btn" data-acct-delfile="${esc(f.id)}"
                            aria-label="${esc(t('common.delete'))}">
                        <iconify-icon icon="lucide:trash-2" width="15"></iconify-icon>
                    </button>
                </li>`).join('')
            : `<li class="is-empty">${esc(t('account.noFiles'))}</li>`;

        return `
            <div class="acct-panel">
                <section class="acct-section">
                    <h3>${esc(t('account.upload'))}</h3>
                    <p class="acct-hint">${esc(t('account.uploadHint'))}</p>
                    <label class="acct-drop">
                        <input type="file" accept=".md,.markdown,.txt" data-acct-file hidden multiple>
                        <iconify-icon icon="lucide:upload-cloud" width="22"></iconify-icon>
                        <span>${esc(t('account.choose'))}</span>
                    </label>
                </section>
                <section class="acct-section">
                    <h3>${esc(t('account.files'))}</h3>
                    <ul class="acct-list acct-files">${rows}</ul>
                </section>
            </div>`;
    }

    /* ----------------------------- panel: site ---------------------------- */

    async function sitePanel() {
        const sites = await API().sites();
        const rows = sites.length
            ? sites.map((s) => `
                <li>
                    <div class="acct-file-meta">
                        <a href="${esc(s.url || `https://${s.subdomain}.metax.academy`)}"
                           target="_blank" rel="noopener">${esc(s.subdomain)}.metax.academy</a>
                        <span>${esc(s.name || '')} · ${esc(fmtDate(s.createdAt || s.created_at))}</span>
                    </div>
                    <button class="icon-btn" data-acct-delsite="${esc(s.subdomain)}"
                            aria-label="${esc(t('common.delete'))}">
                        <iconify-icon icon="lucide:trash-2" width="15"></iconify-icon>
                    </button>
                </li>`).join('')
            : `<li class="is-empty">${esc(t('account.noSites'))}</li>`;

        return `
            <div class="acct-panel">
                <section class="acct-section">
                    <h3>${esc(t('account.newSite'))}</h3>
                    <p class="acct-hint">${esc(t('account.siteHint'))}</p>
                    <form class="acct-form" data-acct-sitecreate>
                        <div class="acct-subdomain">
                            <input type="text" name="subdomain" required minlength="3" maxlength="63"
                                   pattern="[a-zA-Z0-9-]+" placeholder="my-notes" autocomplete="off">
                            <span>.metax.academy</span>
                        </div>
                        <input type="text" name="name" maxlength="60" placeholder="${esc(t('account.siteName'))}">
                        <button class="omega-btn omega-btn-primary omega-btn-sm" type="submit">
                            ${esc(t('account.create'))}
                        </button>
                    </form>
                </section>
                <section class="acct-section">
                    <h3>${esc(t('account.sites'))}</h3>
                    <ul class="acct-list">${rows}</ul>
                </section>
            </div>`;
    }

    /* ----------------------------- panel: keys ---------------------------- */

    async function keysPanel() {
        const keys = await API().keys();
        const rows = keys.length
            ? keys.map((k) => `
                <li class="${k.active ? '' : 'is-revoked'}">
                    <div class="acct-file-meta">
                        <code>${esc(k.keyPrefix)}…</code>
                        <span>${esc(k.name)} · ${esc(fmtDate(k.createdAt))}${k.active ? '' : ` · ${esc(t('account.revoked'))}`}</span>
                    </div>
                    ${k.active ? `<button class="icon-btn" data-acct-delkey="${esc(k.id)}"
                            aria-label="${esc(t('account.revoke'))}">
                        <iconify-icon icon="lucide:ban" width="15"></iconify-icon>
                    </button>` : ''}
                </li>`).join('')
            : `<li class="is-empty">${esc(t('account.noKeys'))}</li>`;

        return `
            <div class="acct-panel">
                <section class="acct-section">
                    <h3>${esc(t('account.newKey'))}</h3>
                    <p class="acct-hint">${esc(t('account.keyHint'))}</p>
                    <form class="acct-form" data-acct-keycreate>
                        <input type="text" name="name" maxlength="60" placeholder="${esc(t('account.keyName'))}">
                        <button class="omega-btn omega-btn-primary omega-btn-sm" type="submit">
                            ${esc(t('account.create'))}
                        </button>
                    </form>
                    <div data-acct-keyout></div>
                </section>
                <section class="acct-section">
                    <h3>${esc(t('account.keys'))}</h3>
                    <ul class="acct-list">${rows}</ul>
                </section>
            </div>`;
    }

    /* ----------------------------- panel: data ---------------------------- */

    async function dataPanel() {
        return `
            <div class="acct-panel">
                <section class="acct-section">
                    <h3>${esc(t('account.export'))}</h3>
                    <p class="acct-hint">${esc(t('account.exportHint'))}</p>
                    <a class="omega-btn omega-btn-outline omega-btn-sm"
                       href="${esc(API().exportUrl())}" download>
                        <iconify-icon icon="lucide:download" width="15"></iconify-icon>
                        ${esc(t('account.download'))}
                    </a>
                </section>
                <section class="acct-section acct-danger">
                    <h3>${esc(t('account.deleteAccount'))}</h3>
                    <p class="acct-hint">${esc(t('account.deleteHint'))}</p>
                    <button class="omega-btn omega-btn-sm acct-btn-danger" data-acct-delete>
                        <iconify-icon icon="lucide:trash-2" width="15"></iconify-icon>
                        ${esc(t('account.deleteForever'))}
                    </button>
                </section>
            </div>`;
    }

    /* ------------------------------- actions ------------------------------ */

    async function handleClick(e) {
        const api = API();

        const opener = e.target.closest('[data-acct-open]');
        if (opener) { open(); return; }

        const tabBtn = e.target.closest('[data-acct-tab]');
        if (tabBtn) { tab = tabBtn.getAttribute('data-acct-tab'); await render(); return; }

        const provider = e.target.closest('[data-acct-signin]');
        if (provider) { api.signIn(provider.getAttribute('data-acct-signin')); return; }

        if (e.target.closest('[data-acct-signout]')) {
            await api.signOut();
            refreshButtons();
            await render();
            toast(t('account.signedOut'));
            return;
        }

        const copyBtn = e.target.closest('[data-acct-copy]');
        if (copyBtn) {
            const input = modal.querySelector(copyBtn.getAttribute('data-acct-copy'));
            if (input) {
                try {
                    await navigator.clipboard.writeText(input.value);
                    toast(t('account.copied'), 'success');
                } catch (err) {
                    input.select();   // clipboard blocked: let them copy by hand
                }
            }
            return;
        }

        if (e.target.closest('[data-acct-refcode]')) {
            await guard(async () => {
                const code = await api.referralCode();
                toast(code ? t('account.codeReady') : t('account.error'), code ? 'success' : 'error');
                await render();
            });
            return;
        }

        if (e.target.closest('[data-acct-push]')) {
            await guard(async () => {
                const res = await api.pushSnapshot();
                toast(res.ok ? t('account.backedUp') : t('account.error'), res.ok ? 'success' : 'error');
            });
            return;
        }

        if (e.target.closest('[data-acct-restore]')) {
            // Restoring merges the cloud snapshot over local state, so ask.
            if (!window.confirm(t('account.restoreConfirm'))) return;
            await guard(async () => {
                const ok = await api.restoreSnapshot();
                toast(ok ? t('account.restored') : t('account.nothingToRestore'), ok ? 'success' : 'error');
                if (ok && window.OmegaAccess) await window.OmegaAccess.refreshFromCloud();
            });
            return;
        }

        const delFile = e.target.closest('[data-acct-delfile]');
        if (delFile) {
            await guard(async () => {
                await api.deleteFile(delFile.getAttribute('data-acct-delfile'));
                await render();
            });
            return;
        }

        const delSite = e.target.closest('[data-acct-delsite]');
        if (delSite) {
            const sub = delSite.getAttribute('data-acct-delsite');
            if (!window.confirm(t('account.deleteSiteConfirm', { name: sub }))) return;
            await guard(async () => {
                await api.deleteSite(sub);
                await render();
            });
            return;
        }

        const delKey = e.target.closest('[data-acct-delkey]');
        if (delKey) {
            if (!window.confirm(t('account.revokeConfirm'))) return;
            await guard(async () => {
                await api.revokeKey(delKey.getAttribute('data-acct-delkey'));
                await render();
            });
            return;
        }

        if (e.target.closest('[data-acct-delete]')) {
            // Two barriers: a typed confirmation, then the API's own check.
            const typed = window.prompt(t('account.deletePrompt'));
            if (typed !== 'DELETE') {
                if (typed !== null) toast(t('account.deleteAborted'), 'error');
                return;
            }
            await guard(async () => {
                const res = await api.deleteAccount();
                if (res.ok) {
                    refreshButtons();
                    close();
                    toast(t('account.deleted'), 'success');
                } else {
                    toast(t('account.error'), 'error');
                }
            });
        }
    }

    async function handleSubmit(e) {
        const api = API();

        const siteForm = e.target.closest('[data-acct-sitecreate]');
        if (siteForm) {
            e.preventDefault();
            const data = new FormData(siteForm);
            await guard(async () => {
                const res = await api.createSite(data.get('subdomain'), data.get('name'));
                if (res.ok) {
                    toast(t('account.siteCreated'), 'success');
                    await render();
                } else {
                    toast((res.data && res.data.error) || t('account.error'), 'error');
                }
            });
            return;
        }

        const keyForm = e.target.closest('[data-acct-keycreate]');
        if (keyForm) {
            e.preventDefault();
            const data = new FormData(keyForm);
            await guard(async () => {
                const res = await api.createKey(data.get('name'));
                if (!res.ok) { toast((res.data && res.data.error) || t('account.error'), 'error'); return; }
                // The plaintext key exists only in this response — show it
                // prominently rather than re-rendering it away.
                const out = modal.querySelector('[data-acct-keyout]');
                if (out) {
                    out.innerHTML = `
                        <div class="acct-keyreveal">
                            <p><strong>${esc(t('account.keyOnce'))}</strong></p>
                            <div class="acct-copyrow">
                                <input type="text" readonly value="${esc(res.data.key)}" id="acct-newkey">
                                <button class="omega-btn omega-btn-outline omega-btn-sm" data-acct-copy="#acct-newkey">
                                    <iconify-icon icon="lucide:copy" width="15"></iconify-icon>
                                </button>
                            </div>
                        </div>`;
                }
            });
        }
    }

    /** Serialise actions and surface unexpected failures as a toast. */
    async function guard(fn) {
        if (busy) return;
        busy = true;
        try {
            await fn();
        } catch (err) {
            toast(t('account.error'), 'error');
        } finally {
            busy = false;
        }
    }

    /* -------------------------------- uploads ----------------------------- */

    // Delegated because the file input is re-created on every render.
    document.addEventListener('change', async (e) => {
        const input = e.target.closest('[data-acct-file]');
        if (!input || !input.files || !input.files.length) return;
        const files = Array.from(input.files);
        await guard(async () => {
            let ok = 0;
            for (const file of files) {
                const res = await API().upload(file);
                if (res.ok) ok++;
                else toast((res.data && res.data.error) || t('account.uploadFailed'), 'error');
            }
            if (ok) toast(t('account.uploaded', { n: ok }), 'success');
            await render();
        });
    });

    /* --------------------------------- boot ------------------------------- */

    function boot() {
        const api = API();
        if (!api || !api.enabled) return;   // no Worker: no account UI at all

        mountButton();
        document.addEventListener('click', (e) => {
            if (e.target.closest('[data-acct-open]')) { e.preventDefault(); open(); }
        });

        window.addEventListener('omega:auth-change', () => {
            refreshButtons();
            if (modal && modal.classList.contains('is-open')) render();
        });

        // Report the outcome of the OAuth round-trip.
        window.addEventListener('omega:auth-result', (e) => {
            const status = e.detail && e.detail.status;
            if (status === 'ok') toast(t('account.welcome'), 'success');
            else if (status === 'error') toast(t('account.signInFailed'), 'error');
        });

        document.addEventListener('i18n:change', () => {
            refreshButtons();
            if (modal && modal.classList.contains('is-open')) render();
        });
    }

    window.OmegaAccountUI = { open, close, mountButton, refreshButtons, toast };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot, { once: true });
    } else {
        boot();
    }
})();
