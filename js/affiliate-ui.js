/* ===================================================================
   Meta-Ω Library — affiliate panel UI  (window.OmegaAffiliateUI)
   -------------------------------------------------------------------
   Presentation layer for window.OmegaAffiliate. Two entry points, one
   renderer:

     mount(el)   → render the panel inline (landing page section)
     start(book) → render the panel in the shared modal (reader gate)

   Both show the same things: this device's referral code and link, a
   progress meter towards the required number of confirmed referrals,
   the inbound/outbound ledger, the receipt redemption box, and — when
   this device arrived through someone else's link — the confirmation
   card that produces the receipt to hand back.
   =================================================================== */

(function () {
    'use strict';

    const t = (k, v) => (window.I18N ? window.I18N.t(k, v) : k);
    const AFF = () => window.OmegaAffiliate;

    let modal = null;
    let modalState = null;
    const mounts = new Set();

    /* ------------------------------- helpers ------------------------------ */

    function esc(s) {
        return String(s == null ? '' : s).replace(
            /[&<>"']/g,
            (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
        );
    }

    function fmtDate(ms) {
        if (!ms) return '—';
        return window.I18N ? window.I18N.formatDate(ms) : new Date(ms).toLocaleDateString();
    }

    function toast(message, kind) {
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

    /* ------------------------------ rendering ----------------------------- */

    function meterMarkup(stats) {
        const pct = stats.need ? Math.min(100, Math.round((stats.confirmed / stats.need) * 100)) : 100;
        const pips = Array.from({ length: stats.need }, (_, i) =>
            `<span class="aff-pip${i < stats.confirmed ? ' is-on' : ''}"></span>`
        ).join('');
        return `
            <div class="aff-meter${stats.satisfied ? ' is-satisfied' : ''}">
                <div class="aff-meter-head">
                    <span>${esc(t('aff.progress', { have: stats.confirmed, need: stats.need }))}</span>
                    <span>${pct}%</span>
                </div>
                <div class="aff-meter-track"><div class="aff-meter-bar" style="width:${pct}%"></div></div>
                <div class="aff-pips">${pips}</div>
            </div>`;
    }

    function ledgerMarkup(stats) {
        const rows = stats.outbound.concat(stats.inbound);
        if (!rows.length) return `<p class="bm-empty">${esc(t('aff.none'))}</p>`;
        return `<div class="aff-list">${rows
            .map((r) => {
                const confirmed = r.status === 'confirmed';
                const arrow = r.direction === 'out' ? 'lucide:arrow-up-right' : 'lucide:arrow-down-left';
                return `
                <div class="aff-row">
                    <span class="omega-chip">
                        <iconify-icon class="omega-flip" icon="${arrow}" width="13"></iconify-icon>
                        <span class="omega-ltr">${esc(r.code)}</span>
                    </span>
                    <span class="aff-row-meta">${esc(fmtDate(r.confirmedAt || r.createdAt))}</span>
                    <span class="aff-row-status ${confirmed ? 'is-confirmed' : 'is-pending'}">
                        ${esc(confirmed ? t('aff.confirmed') : t('aff.pending'))}
                    </span>
                </div>`;
            })
            .join('')}</div>`;
    }

    async function inboundMarkup() {
        const code = await window.OmegaDB.getSetting('referred-by', null);
        if (!code) return '';
        const inbound = await window.OmegaDB.getAffiliates('in');
        const row = inbound.find((r) => r.code === code);
        const confirmed = row && row.status === 'confirmed';

        if (confirmed) {
            const res = await AFF().confirmInbound(code);
            return `
                <div class="aff-notice">
                    <iconify-icon icon="lucide:check-circle-2" width="16"></iconify-icon>
                    <div>
                        <p>${esc(t('aff.alreadyConfirmed'))}</p>
                        ${res.ok ? `
                        <div class="aff-receipt" data-aff-receipt>${esc(res.link)}</div>
                        <div class="gate-actions" style="justify-content:flex-start;margin-block-start:.5rem">
                            <button type="button" class="omega-btn omega-btn-ghost omega-btn-sm"
                                    data-aff-copy="${esc(res.link)}">
                                <iconify-icon icon="lucide:copy" width="14"></iconify-icon>
                                <span data-aff-copy-label>${esc(t('aff.copy'))}</span>
                            </button>
                            <button type="button" class="omega-btn omega-btn-ghost omega-btn-sm"
                                    data-aff-share="${esc(res.link)}">
                                <iconify-icon icon="lucide:share-2" width="14"></iconify-icon>
                                <span>${esc(t('aff.share'))}</span>
                            </button>
                        </div>` : ''}
                    </div>
                </div>`;
        }

        return `
            <div class="aff-notice">
                <iconify-icon icon="lucide:user-plus" width="16"></iconify-icon>
                <div>
                    <p>${esc(t('aff.referredBy', { code }))}</p>
                    <button type="button" class="omega-btn omega-btn-primary omega-btn-sm"
                            style="margin-block-start:.55rem" data-aff-confirm="${esc(code)}">
                        <iconify-icon icon="lucide:check" width="14"></iconify-icon>
                        <span>${esc(t('aff.confirmSelf'))}</span>
                    </button>
                </div>
            </div>`;
    }

    async function panelMarkup() {
        const stats = await AFF().stats();
        const inbound = await inboundMarkup();

        return `
            <div class="aff-card">
                <div>
                    <h3 class="gate-title" style="font-size:1.05rem;text-align:start">${esc(t('aff.title'))}</h3>
                    <p class="btc-subtitle" style="margin:.35rem 0 0">${esc(t('aff.subtitle'))}</p>
                </div>

                <div>
                    <span class="btc-field-label">${esc(t('aff.yourCode'))}</span>
                    <div class="aff-code-box">
                        <span class="aff-code">${esc(stats.code)}</span>
                        <div style="display:flex;gap:.4rem;flex-wrap:wrap">
                            <button type="button" class="omega-btn omega-btn-ghost omega-btn-sm"
                                    data-aff-copy="${esc(stats.link)}">
                                <iconify-icon icon="lucide:copy" width="14"></iconify-icon>
                                <span data-aff-copy-label>${esc(t('aff.copy'))}</span>
                            </button>
                            <button type="button" class="omega-btn omega-btn-primary omega-btn-sm"
                                    data-aff-share="${esc(stats.link)}">
                                <iconify-icon icon="lucide:share-2" width="14"></iconify-icon>
                                <span>${esc(t('aff.share'))}</span>
                            </button>
                        </div>
                    </div>
                    <p class="aff-link" style="margin-block-start:.45rem">${esc(stats.link)}</p>
                </div>

                ${meterMarkup(stats)}
                ${inbound}

                <div>
                    <span class="btc-field-label">${esc(t('aff.status'))}</span>
                    ${ledgerMarkup(stats)}
                </div>

                <form data-aff-redeem>
                    <span class="btc-field-label">${esc(t('aff.yourLink'))}</span>
                    <input type="text" class="aff-input" name="receipt" spellcheck="false"
                           autocomplete="off" placeholder="library.html?receipt=…">
                    <p class="aff-status" data-aff-status></p>
                    <button type="submit" class="omega-btn omega-btn-outline omega-btn-sm">
                        <iconify-icon icon="lucide:badge-check" width="14"></iconify-icon>
                        <span>${esc(t('aff.confirmSelf'))}</span>
                    </button>
                </form>

                <div class="aff-notice">
                    <iconify-icon icon="lucide:shield-check" width="16"></iconify-icon>
                    <span>${esc(t('aff.localNotice'))}</span>
                </div>

                <div style="display:flex;gap:.5rem;flex-wrap:wrap">
                    <button type="button" class="omega-btn omega-btn-ghost omega-btn-sm" data-aff-simulate>
                        <iconify-icon icon="lucide:flask-conical" width="14"></iconify-icon>
                        <span>${esc(t('aff.simulate'))}</span>
                    </button>
                    <button type="button" class="omega-btn omega-btn-ghost omega-btn-sm" data-aff-reset>
                        <iconify-icon icon="lucide:rotate-ccw" width="14"></iconify-icon>
                        <span>${esc(t('aff.reset'))}</span>
                    </button>
                </div>
            </div>`;
    }

    async function render(root) {
        if (!root) return;
        root.innerHTML = await panelMarkup();
    }

    /** Re-render every mounted panel plus the modal, after any state change. */
    async function refreshAll() {
        for (const el of Array.from(mounts)) {
            if (!el.isConnected) {
                mounts.delete(el);
                continue;
            }
            await render(el);
        }
        if (modal && modal.classList.contains('is-open')) {
            await render(modal.querySelector('#aff-body'));
        }
        document.dispatchEvent(new CustomEvent('omega:affiliate-change'));
    }

    /* ------------------------------ delegation ---------------------------- */

    async function handleClick(e) {
        const copyBtn = e.target.closest('[data-aff-copy]');
        if (copyBtn) {
            e.preventDefault();
            const ok = await AFF().copy(copyBtn.getAttribute('data-aff-copy'));
            const label = copyBtn.querySelector('[data-aff-copy-label]');
            copyBtn.classList.toggle('is-done', ok);
            if (label) {
                label.textContent = t(ok ? 'aff.copied' : 'common.copyFailed');
                setTimeout(() => {
                    label.textContent = t('aff.copy');
                    copyBtn.classList.remove('is-done');
                }, 1800);
            }
            return;
        }

        const shareBtn = e.target.closest('[data-aff-share]');
        if (shareBtn) {
            e.preventDefault();
            const link = shareBtn.getAttribute('data-aff-share');
            const res = await AFF().share(t('aff.subtitle'), link);
            if (res.ok && res.via === 'clipboard') toast(t('aff.copied'), 'success');
            return;
        }

        const confirmBtn = e.target.closest('[data-aff-confirm]');
        if (confirmBtn) {
            e.preventDefault();
            const res = await AFF().confirmInbound(confirmBtn.getAttribute('data-aff-confirm'));
            if (!res.ok) {
                toast(t(res.reason === 'own-code' ? 'aff.ownCode' : 'aff.none'), 'error');
                return;
            }
            toast(t('aff.confirmed.toast'), 'success');
            await refreshAll();
            return;
        }

        const simBtn = e.target.closest('[data-aff-simulate]');
        if (simBtn) {
            e.preventDefault();
            const res = await AFF().simulateReferral();
            toast(res.ok ? t('aff.confirmed.toast') : t('aff.alreadyConfirmed'), res.ok ? 'success' : 'error');
            await refreshAll();
            if (res.ok && res.unlocked && res.unlocked.length) {
                document.dispatchEvent(
                    new CustomEvent('omega:unlocked', { detail: { bookId: res.unlocked[0].id, mode: 'affiliate' } })
                );
            }
            return;
        }

        const resetBtn = e.target.closest('[data-aff-reset]');
        if (resetBtn) {
            e.preventDefault();
            await AFF().reset();
            toast(t('aff.reset'), 'success');
            await refreshAll();
        }
    }

    async function handleSubmit(e) {
        const form = e.target.closest('[data-aff-redeem]');
        if (!form) return;
        e.preventDefault();

        const input = form.querySelector('input[name="receipt"]');
        const status = form.querySelector('[data-aff-status]');
        const raw = (input && input.value) || '';
        // Accept either the bare token or a full ?receipt= link.
        const token = (raw.match(/receipt=([^&\s]+)/) || [null, raw.trim()])[1];

        if (!token) {
            if (status) {
                status.className = 'aff-status is-error';
                status.textContent = t('aff.none');
            }
            return;
        }

        if (status) {
            status.className = 'aff-status is-busy';
            status.textContent = t('btc.verifying');
        }

        const res = await AFF().redeem(token);
        const messages = {
            credited: 'aff.confirmed.toast',
            malformed: 'aff.none',
            'bad-signature': 'aff.none',
            'wrong-code': 'aff.ownCode',
            'own-device': 'aff.ownCode',
            duplicate: 'aff.alreadyConfirmed'
        };
        const msg = t(messages[res.reason] || 'aff.none');

        if (status) {
            status.className = `aff-status ${res.ok ? 'is-ok' : 'is-error'}`;
            status.textContent = msg;
        }
        toast(msg, res.ok ? 'success' : 'error');

        if (res.ok) {
            if (input) input.value = '';
            await refreshAll();
            if (res.unlocked && res.unlocked.length) {
                document.dispatchEvent(
                    new CustomEvent('omega:unlocked', { detail: { bookId: res.unlocked[0].id, mode: 'affiliate' } })
                );
            }
        }
    }

    function wire(root) {
        root.addEventListener('click', handleClick);
        root.addEventListener('submit', handleSubmit);
    }

    /* -------------------------------- modal ------------------------------- */

    function ensureModal() {
        if (modal) return modal;
        modal = document.createElement('div');
        modal.className = 'omega-modal';
        modal.id = 'aff-modal';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.innerHTML = `
            <div class="omega-modal-backdrop" data-aff-close></div>
            <div class="omega-modal-panel" role="document">
                <header class="omega-modal-head">
                    <div>
                        <p class="omega-modal-eyebrow" id="aff-eyebrow"></p>
                        <h2 class="omega-modal-title">${esc(t('aff.title'))}</h2>
                    </div>
                    <button class="icon-btn" data-aff-close aria-label="${esc(t('common.close'))}">
                        <iconify-icon icon="lucide:x" width="18"></iconify-icon>
                    </button>
                </header>
                <div class="omega-modal-body" id="aff-body"></div>
            </div>`;
        document.body.appendChild(modal);
        wire(modal);
        modal.addEventListener('click', (e) => {
            if (e.target.closest('[data-aff-close]')) closeModal();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && modal.classList.contains('is-open')) closeModal();
        });
        return modal;
    }

    function closeModal() {
        if (modal) modal.classList.remove('is-open');
        document.body.classList.remove('omega-modal-open');
        const cb = modalState && modalState.onClose;
        modalState = null;
        if (typeof cb === 'function') cb();
    }

    async function start(book, onClose) {
        ensureModal();
        modalState = { book, onClose };
        const eyebrow = modal.querySelector('#aff-eyebrow');
        eyebrow.textContent = book ? (window.I18N ? window.I18N.field(book, 'title') : book.title) : '';
        await render(modal.querySelector('#aff-body'));
        modal.classList.add('is-open');
        document.body.classList.add('omega-modal-open');
    }

    /** Render the panel inline into `el` and keep it refreshed. */
    async function mount(el) {
        if (!el) return;
        mounts.add(el);
        wire(el);
        await render(el);
    }

    window.OmegaAffiliateUI = { mount, start, close: closeModal, refresh: refreshAll, toast };

    // Re-render on language change so labels follow the switcher.
    document.addEventListener('i18n:change', () => {
        refreshAll();
    });
})();
