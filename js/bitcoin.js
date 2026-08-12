/* ===================================================================
   Meta-Ω Library — Bitcoin purchase gate  (window.OmegaBitcoin)
   -------------------------------------------------------------------
   The fourth book of a series — and every book after it — is gated
   behind a purchase of 1 BTC. This module renders the step-by-step
   guide, shows the live BTC rate from the Binance public API, accepts
   a transaction id, validates its shape, stores the receipt in
   IndexedDB and grants the unlock through OmegaAccess.

   Live rate
   ---------
     GET https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT
   A public, key-less, CORS-enabled endpoint. A short-lived in-memory
   cache (60 s) keeps the modal snappy and avoids hammering the API.
   Optional secondary symbols (BTCEUR) let the reader see a familiar
   fiat figure.

   What this page can and cannot do
   --------------------------------
   A static site has no custody and no server, so it cannot watch the
   Bitcoin chain. What it CAN do honestly is: quote a genuinely live
   rate, guide the reader through a real transfer, validate the TXID
   format (64 hexadecimal characters), store the receipt locally, and
   link the reader to a block explorer so they can verify their own
   payment. That boundary is stated to the reader in btc.demoNotice —
   the flow is a demonstration, not a payment processor.

   Wiring a real settlement later means replacing verifyTxid() with a
   call to your own backend (or a watch-only xpub service). Nothing
   else in the module, the gate logic or the storage shape changes.
   =================================================================== */

(function () {
    'use strict';

    /*
      Binance public market-data endpoints, tried in order.
      ----------------------------------------------------
      `api.binance.com` is the canonical host, but it answers HTTP 451
      ("Service unavailable from a restricted location") from several
      regions and — crucially — sends no Access-Control-Allow-Origin
      header, so a browser cannot read it from a static site.
      `data-api.binance.vision` is Binance's official public market-data
      mirror: same /api/v3 contract, no key, and it does reply with
      `access-control-allow-origin: *`. We therefore try the mirror first
      and fall back to the primary hosts, so the price still resolves
      wherever the reader happens to be.
    */
    const TICKER_HOSTS = [
        'https://data-api.binance.vision/api/v3/ticker/price',
        'https://api.binance.com/api/v3/ticker/price',
        'https://api-gcp.binance.com/api/v3/ticker/price'
    ];
    const TICKER = TICKER_HOSTS[0];
    const SYMBOL = 'BTCUSDT';
    const ALT_SYMBOL = 'BTCEUR';
    const RATE_TTL = 60 * 1000;
    const EXPLORER = 'https://mempool.space/tx/';

    /* Demonstration destination address. Replace with your own receiving
       address (or a per-order address from your backend) in production. */
    const PAY_ADDRESS = 'bc1qmetaomegademoaddress000000000000000000';

    const t = (k, v) => (window.I18N ? window.I18N.t(k, v) : k);
    const DB = () => window.OmegaDB;

    let rateCache = null; // { usd, eur, at }
    let modal = null;
    let state = null; // { book, rule, step }

    /* ------------------------------ helpers ------------------------------- */

    function esc(s) {
        return String(s == null ? '' : s).replace(
            /[&<>"']/g,
            (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
        );
    }

    function priceBTC(book) {
        return window.OmegaAccess ? window.OmegaAccess.priceBTC(book) : 1;
    }

    function bookTitle(book) {
        if (!book) return '';
        return window.I18N ? window.I18N.field(book, 'title') : book.title;
    }

    function fmt(n, digits) {
        if (window.I18N && window.I18N.formatNumber) {
            return window.I18N.formatNumber(n, { maximumFractionDigits: digits, minimumFractionDigits: 0 });
        }
        return Number(n).toFixed(digits);
    }

    /** 64 lowercase/uppercase hexadecimal characters — the Bitcoin TXID shape. */
    function isValidTxid(value) {
        return /^[0-9a-fA-F]{64}$/.test(String(value || '').trim());
    }

    function explorerUrl(txid) {
        return EXPLORER + String(txid).trim().toLowerCase();
    }

    /* ------------------------------- rate --------------------------------- */

    /** Remembers the first host that answered, so later calls go straight there. */
    let liveHost = null;

    async function fetchFromHost(host, symbol) {
        const res = await fetch(`${host}?symbol=${encodeURIComponent(symbol)}`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`Binance ${symbol} → ${res.status}`);
        const json = await res.json();
        const price = Number(json.price);
        if (!isFinite(price) || price <= 0) throw new Error(`Binance ${symbol} → bad payload`);
        return price;
    }

    async function fetchSymbol(symbol) {
        const hosts = liveHost
            ? [liveHost].concat(TICKER_HOSTS.filter((h) => h !== liveHost))
            : TICKER_HOSTS;

        let lastError = null;
        for (const host of hosts) {
            try {
                const price = await fetchFromHost(host, symbol);
                liveHost = host;
                return price;
            } catch (err) {
                // 451 / CORS / network — move on to the next mirror
                lastError = err;
            }
        }
        throw lastError || new Error(`Binance ${symbol} → unreachable`);
    }

    /**
     * Live BTC rate. Returns { usd, eur, at, cached }.
     * `force` bypasses the 60 s cache.
     */
    async function getRate(force) {
        if (!force && rateCache && Date.now() - rateCache.at < RATE_TTL) {
            return Object.assign({}, rateCache, { cached: true });
        }
        const usd = await fetchSymbol(SYMBOL);
        let eur = null;
        try {
            eur = await fetchSymbol(ALT_SYMBOL);
        } catch (_) {
            /* the secondary pair is a nicety, never a failure */
        }
        rateCache = { usd, eur, at: Date.now() };
        return Object.assign({}, rateCache, { cached: false });
    }

    /* ------------------------------ purchase ------------------------------ */

    /**
     * Record a payment and unlock the book.
     * Returns { ok, reason, txid?, access? } — reason ∈
     *   'recorded' | 'invalid-txid' | 'duplicate'
     */
    async function verifyTxid(book, txidRaw) {
        const txid = String(txidRaw || '').trim().toLowerCase();
        if (!isValidTxid(txid)) return { ok: false, reason: 'invalid-txid' };

        const existing = await DB().getPurchases();
        if (existing.some((p) => p.txid === txid && p.bookId !== book.id)) {
            return { ok: false, reason: 'duplicate' };
        }

        let rateUSD = null;
        try {
            rateUSD = (await getRate()).usd;
        } catch (_) {
            /* an unreachable API must not block a reader who really paid */
        }

        const access = await window.OmegaAccess.grantFromPurchase(book, txid, rateUSD);
        return { ok: true, reason: 'recorded', txid, access };
    }

    /* -------------------------------- modal ------------------------------- */

    function ensureModal() {
        if (modal) return modal;
        modal = document.createElement('div');
        modal.className = 'omega-modal';
        modal.id = 'btc-modal';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.innerHTML = `
            <div class="omega-modal-backdrop" data-btc-close></div>
            <div class="omega-modal-panel btc-panel" role="document">
                <header class="omega-modal-head">
                    <div>
                        <p class="omega-modal-eyebrow" id="btc-eyebrow"></p>
                        <h2 class="omega-modal-title" id="btc-heading"></h2>
                    </div>
                    <button class="icon-btn" data-btc-close aria-label="${esc(t('common.close'))}">
                        <iconify-icon icon="lucide:x" width="18"></iconify-icon>
                    </button>
                </header>
                <div class="omega-modal-body" id="btc-body"></div>
                <footer class="omega-modal-foot" id="btc-foot"></footer>
            </div>`;
        document.body.appendChild(modal);

        modal.addEventListener('click', onModalClick);
        modal.addEventListener('submit', onModalSubmit);
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && modal.classList.contains('is-open')) close();
        });
        return modal;
    }

    function open() {
        ensureModal().classList.add('is-open');
        document.body.classList.add('omega-modal-open');
    }

    function close() {
        if (modal) modal.classList.remove('is-open');
        document.body.classList.remove('omega-modal-open');
        const cb = state && state.onClose;
        state = null;
        if (typeof cb === 'function') cb();
    }

    async function onModalClick(e) {
        if (e.target.closest('[data-btc-close]')) {
            close();
            return;
        }
        const refresh = e.target.closest('[data-btc-refresh]');
        if (refresh) {
            e.preventDefault();
            await renderRate(true);
            return;
        }
        const copyBtn = e.target.closest('[data-btc-copy]');
        if (copyBtn) {
            e.preventDefault();
            const value = copyBtn.getAttribute('data-btc-copy');
            const ok = window.OmegaAffiliate
                ? await window.OmegaAffiliate.copy(value)
                : await navigator.clipboard.writeText(value).then(() => true, () => false);
            copyBtn.classList.toggle('is-done', ok);
            const label = copyBtn.querySelector('[data-btc-copy-label]');
            if (label) {
                label.textContent = t(ok ? 'aff.copied' : 'common.copyFailed');
                setTimeout(() => {
                    label.textContent = t('aff.copy');
                    copyBtn.classList.remove('is-done');
                }, 1800);
            }
        }
    }

    async function onModalSubmit(e) {
        const form = e.target.closest('[data-btc-form]');
        if (!form) return;
        e.preventDefault();
        if (!state || !state.book) return;

        const input = form.querySelector('#btc-txid');
        const status = form.querySelector('#btc-status');
        const submit = form.querySelector('[type="submit"]');
        const value = input ? input.value : '';

        if (!isValidTxid(value)) {
            if (status) {
                status.className = 'btc-status is-error';
                status.textContent = t('btc.invalidTxid');
            }
            if (input) input.focus();
            return;
        }

        if (submit) {
            submit.disabled = true;
            submit.textContent = t('btc.verifying');
        }
        if (status) {
            status.className = 'btc-status is-busy';
            status.textContent = t('btc.verifying');
        }

        const res = await verifyTxid(state.book, value);

        if (submit) {
            submit.disabled = false;
            submit.textContent = t('btc.verify');
        }
        if (!res.ok) {
            if (status) {
                status.className = 'btc-status is-error';
                status.textContent = res.reason === 'duplicate' ? t('btc.invalidTxid') : t('btc.invalidTxid');
            }
            return;
        }

        renderSuccess(res.txid);
        document.dispatchEvent(
            new CustomEvent('omega:unlocked', { detail: { bookId: state.book.id, mode: 'purchase', txid: res.txid } })
        );
    }

    /* ------------------------------ rendering ----------------------------- */

    function stepsMarkup() {
        return [1, 2, 3, 4, 5]
            .map(
                (n) => `
                <li class="btc-step">
                    <span class="btc-step-num">${n}</span>
                    <div class="btc-step-text">
                        <h4 class="btc-step-title">${esc(t(`btc.step${n}.title`))}</h4>
                        <p class="btc-step-body">${esc(t(`btc.step${n}.body`))}</p>
                    </div>
                </li>`
            )
            .join('');
    }

    function renderBody() {
        const body = modal.querySelector('#btc-body');
        const price = priceBTC(state.book);
        modal.querySelector('#btc-eyebrow').textContent = bookTitle(state.book);
        modal.querySelector('#btc-heading').textContent = t('btc.title');

        body.innerHTML = `
            <p class="btc-subtitle">${esc(t('btc.subtitle'))}</p>

            <div class="btc-rate-card" id="btc-rate-card">
                <div class="btc-rate-row">
                    <span class="btc-rate-label">${esc(t('btc.price'))}</span>
                    <strong class="btc-rate-price" dir="ltr">${esc(fmt(price, 8))} BTC</strong>
                </div>
                <div class="btc-rate-row">
                    <span class="btc-rate-label">${esc(t('btc.liveRate'))}</span>
                    <span class="btc-rate-value" id="btc-rate-value">${esc(t('btc.fetching'))}</span>
                </div>
                <div class="btc-rate-row">
                    <span class="btc-rate-label">${esc(t('btc.network'))}</span>
                    <span class="btc-rate-value">${esc(t('btc.networkValue'))}</span>
                </div>
                <div class="btc-rate-foot">
                    <span class="btc-rate-stamp" id="btc-rate-stamp"></span>
                    <button type="button" class="omega-btn omega-btn-ghost omega-btn-sm" data-btc-refresh>
                        <iconify-icon icon="lucide:refresh-cw" width="15"></iconify-icon>
                        <span>${esc(t('btc.refresh'))}</span>
                    </button>
                </div>
            </div>

            <ol class="btc-steps">${stepsMarkup()}</ol>

            <div class="btc-address-block">
                <span class="btc-field-label">${esc(t('btc.address'))}</span>
                <div class="btc-copy-row">
                    <code class="btc-address" dir="ltr">${esc(PAY_ADDRESS)}</code>
                    <button type="button" class="omega-btn omega-btn-ghost omega-btn-sm" data-btc-copy="${esc(PAY_ADDRESS)}">
                        <iconify-icon icon="lucide:copy" width="15"></iconify-icon>
                        <span data-btc-copy-label>${esc(t('aff.copy'))}</span>
                    </button>
                </div>
            </div>

            <form class="btc-form" data-btc-form novalidate>
                <label class="btc-field-label" for="btc-txid">${esc(t('btc.txid'))}</label>
                <input id="btc-txid" name="txid" type="text" class="btc-input" dir="ltr" spellcheck="false"
                       autocomplete="off" maxlength="64" placeholder="${esc(t('btc.txidPlaceholder'))}">
                <p class="btc-status" id="btc-status"></p>
                <button type="submit" class="omega-btn omega-btn-primary btc-submit">${esc(t('btc.verify'))}</button>
            </form>

            <p class="btc-notice">
                <iconify-icon icon="lucide:info" width="16"></iconify-icon>
                <span>${esc(t('btc.demoNotice'))}</span>
            </p>`;

        modal.querySelector('#btc-foot').innerHTML = `
            <button type="button" class="omega-btn omega-btn-ghost" data-btc-close>${esc(t('common.close'))}</button>`;

        renderRate(false);
    }

    async function renderRate(force) {
        const valueEl = modal && modal.querySelector('#btc-rate-value');
        const stampEl = modal && modal.querySelector('#btc-rate-stamp');
        if (!valueEl) return;

        valueEl.textContent = t('btc.fetching');
        valueEl.className = 'btc-rate-value is-busy';

        try {
            const rate = await getRate(force);
            const price = priceBTC(state ? state.book : null);
            const parts = [`${fmt(rate.usd, 2)} USD`];
            if (rate.eur) parts.push(`${fmt(rate.eur, 2)} EUR`);
            valueEl.className = 'btc-rate-value';
            valueEl.setAttribute('dir', 'ltr');
            valueEl.textContent = parts.join(' · ');

            if (stampEl) {
                const total = t('btc.equivalent', { value: fmt(rate.usd * price, 2), fiat: 'USD' });
                const time = window.I18N ? window.I18N.formatTime(rate.at) : new Date(rate.at).toLocaleTimeString();
                stampEl.textContent = `${total} — ${t('btc.updated', { time })}`;
            }
        } catch (_) {
            valueEl.className = 'btc-rate-value is-error';
            valueEl.textContent = t('btc.error');
            if (stampEl) stampEl.textContent = '';
        }
    }

    function renderSuccess(txid) {
        const body = modal.querySelector('#btc-body');
        body.innerHTML = `
            <div class="btc-success">
                <span class="btc-success-icon"><iconify-icon icon="lucide:check-check" width="30"></iconify-icon></span>
                <h3 class="btc-success-title">${esc(t('btc.verified'))}</h3>
                <p class="btc-success-book">${esc(bookTitle(state.book))}</p>
                <code class="btc-success-txid" dir="ltr">${esc(txid)}</code>
                <a class="omega-btn omega-btn-ghost omega-btn-sm" href="${esc(explorerUrl(txid))}"
                   target="_blank" rel="noopener noreferrer">
                    <iconify-icon icon="lucide:external-link" width="15"></iconify-icon>
                    <span>mempool.space</span>
                </a>
            </div>`;
        modal.querySelector('#btc-foot').innerHTML = `
            <button type="button" class="omega-btn omega-btn-primary" data-btc-close>${esc(t('gate.readNow'))}</button>`;
    }

    /* -------------------------------- entry ------------------------------- */

    /** Open the purchase guide for a book. `onClose` fires when it closes. */
    function start(book, onClose) {
        ensureModal();
        state = { book, onClose };
        renderBody();
        open();
        return modal;
    }

    window.OmegaBitcoin = {
        start,
        close,
        getRate,
        verifyTxid,
        isValidTxid,
        explorerUrl,
        address: PAY_ADDRESS,
        symbol: SYMBOL,
        endpoint: TICKER,
        endpoints: TICKER_HOSTS.slice()
    };
})();
