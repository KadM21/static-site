/* ===================================================================
   Meta-Ω Library — affiliate / referral system  (window.OmegaAffiliate)
   -------------------------------------------------------------------
   The third book of every series is gated behind a minimum number of
   *confirmed referrals*. This site is fully static — no server, no
   database, no accounts — so the referral chain has to be carried by
   the link itself and stored in IndexedDB on each device.

   How it works without a server
   -----------------------------
   1. Every device gets a stable, self-generated referral code
      (settings → 'affiliate-code'). Format: OMG-XXXXXX, derived from
      crypto.getRandomValues so collisions are effectively impossible
      at this scale.

   2. The reader shares  library.html?ref=OMG-XXXXXX .

   3. A visitor arriving with ?ref= gets an 'in' affiliate row written
      on THEIR device (status 'pending' until they act) plus a small
      confirmation card. Confirming writes status 'confirmed' and
      produces a signed *referral receipt* — a short base64url token
      containing { code, visitorId, ts, sig }.

   4. The receipt is what travels back to the referrer. Three
      transports, all working on a purely static site:
        (a) same device / same browser → the 'out' row is written
            directly (useful for testing and family devices);
        (b) a one-click send-back link  library.html?receipt=<token>
            shared through the Web Share API, WhatsApp, e-mail or a
            plain copy-paste;
        (c) manual paste of the token into the affiliate panel.

   5. Redeeming a receipt on the referrer's device: validates the
      signature, checks the code belongs to this device, rejects
      own-device receipts and duplicates (by visitorId), writes an
      'out' row with status 'confirmed', then asks OmegaAccess to
      re-evaluate affiliate-gated books so they unlock immediately.

   The signature is SHA-256(SALT|code|visitorId|ts) truncated to 24
   chars. On a static site this cannot be a security boundary — it only
   stops accidental or casual forgery and keeps the token self-checking.
   Upgrading to a real server later means replacing sign()/verify()
   and nothing else: the storage shape, the UI and the gate logic all
   stay exactly as they are.

   Settings keys used
   ------------------
     affiliate-code       this device's own referral code
     visitor-id           this device's opaque visitor id
     redeemed-receipts    array of visitorIds already credited
     referred-by          the code that referred this device (if any)
   =================================================================== */

(function () {
    'use strict';

    const SALT = 'meta-omega-affiliate-v1';
    const CODE_PREFIX = 'OMG-';
    const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I/O/0/1
    const CODE_LEN = 6;
    const SIG_LEN = 24;

    const t = (k, v) => (window.I18N ? window.I18N.t(k, v) : k);
    const DB = () => window.OmegaDB;

    let cachedCode = null;
    let cachedVisitor = null;

    /* ----------------------------- primitives ----------------------------- */

    function randomChars(n) {
        const out = [];
        if (window.crypto && window.crypto.getRandomValues) {
            const buf = new Uint8Array(n);
            window.crypto.getRandomValues(buf);
            for (let i = 0; i < n; i++) out.push(CODE_ALPHABET[buf[i] % CODE_ALPHABET.length]);
        } else {
            for (let i = 0; i < n; i++) out.push(CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]);
        }
        return out.join('');
    }

    function newCode() {
        return CODE_PREFIX + randomChars(CODE_LEN);
    }

    function newVisitorId() {
        if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
        return `v-${Date.now().toString(36)}-${randomChars(10).toLowerCase()}`;
    }

    function isCode(value) {
        return typeof value === 'string' && new RegExp(`^${CODE_PREFIX}[${CODE_ALPHABET}]{${CODE_LEN}}$`).test(value.trim().toUpperCase());
    }

    /* --------------------------- base64url + hash -------------------------- */

    function b64urlEncode(str) {
        const bytes = new TextEncoder().encode(str);
        let bin = '';
        bytes.forEach((b) => {
            bin += String.fromCharCode(b);
        });
        return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }

    function b64urlDecode(token) {
        const pad = token.length % 4 === 0 ? '' : '='.repeat(4 - (token.length % 4));
        const bin = atob(token.replace(/-/g, '+').replace(/_/g, '/') + pad);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new TextDecoder().decode(bytes);
    }

    function toHex(buffer) {
        return Array.from(new Uint8Array(buffer))
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('');
    }

    /** Deterministic fallback when crypto.subtle is unavailable (http:// origins). */
    function fnvHash(str) {
        let h1 = 0x811c9dc5;
        let h2 = 0x01000193;
        for (let i = 0; i < str.length; i++) {
            const c = str.charCodeAt(i);
            h1 = (h1 ^ c) >>> 0;
            h1 = Math.imul(h1, 0x01000193) >>> 0;
            h2 = (h2 + Math.imul(c + i + 1, 0x85ebca6b)) >>> 0;
            h2 = ((h2 << 7) | (h2 >>> 25)) >>> 0;
        }
        const a = h1.toString(16).padStart(8, '0');
        const b = h2.toString(16).padStart(8, '0');
        return (a + b + a.split('').reverse().join('') + b.split('').reverse().join('')).slice(0, SIG_LEN);
    }

    async function sign(code, visitorId, ts) {
        const payload = `${SALT}|${code}|${visitorId}|${ts}`;
        if (window.crypto && window.crypto.subtle && window.crypto.subtle.digest) {
            try {
                const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
                return toHex(digest).slice(0, SIG_LEN);
            } catch (_) {
                /* fall through */
            }
        }
        return fnvHash(payload);
    }

    async function verify(receipt) {
        if (!receipt || !receipt.code || !receipt.visitorId || !receipt.ts || !receipt.sig) return false;
        const expected = await sign(receipt.code, receipt.visitorId, receipt.ts);
        return expected === receipt.sig;
    }

    /* ------------------------------ identity ------------------------------ */

    /** This device's referral code — created on first call, then stable. */
    async function myCode() {
        if (cachedCode) return cachedCode;
        let code = await DB().getSetting('affiliate-code', null);
        if (!isCode(code)) {
            code = newCode();
            await DB().setSetting('affiliate-code', code);
        }
        cachedCode = code;
        return code;
    }

    /** Opaque, stable id for this device — used to de-duplicate referrals. */
    async function visitorId() {
        if (cachedVisitor) return cachedVisitor;
        let id = await DB().getSetting('visitor-id', null);
        if (!id) {
            id = newVisitorId();
            await DB().setSetting('visitor-id', id);
        }
        cachedVisitor = id;
        return id;
    }

    function baseUrl() {
        const url = new URL(window.location.href);
        url.hash = '';
        url.search = '';
        return url;
    }

    /** The shareable referral link for this device. */
    async function myLink() {
        const code = await myCode();
        const url = baseUrl();
        url.searchParams.set('ref', code);
        return url.toString();
    }

    /** The send-back link a referred visitor hands to their referrer. */
    function receiptLink(token) {
        const url = baseUrl();
        url.searchParams.set('receipt', token);
        return url.toString();
    }

    /* ------------------------------ receipts ------------------------------ */

    /** Build a signed receipt token proving "visitorId was referred by code". */
    async function buildReceipt(code) {
        const vid = await visitorId();
        const ts = Date.now();
        const sig = await sign(code, vid, ts);
        return b64urlEncode(JSON.stringify({ v: 1, code, visitorId: vid, ts, sig }));
    }

    function parseReceipt(token) {
        try {
            const obj = JSON.parse(b64urlDecode(String(token).trim()));
            if (!obj || typeof obj !== 'object') return null;
            return obj;
        } catch (_) {
            return null;
        }
    }

    /**
     * Credit a referral on the referrer's device.
     * Returns { ok, reason, stats? } — reason ∈
     *   'credited' | 'malformed' | 'bad-signature' | 'wrong-code' |
     *   'own-device' | 'duplicate'
     */
    async function redeem(token) {
        const receipt = parseReceipt(token);
        if (!receipt) return { ok: false, reason: 'malformed' };
        if (!(await verify(receipt))) return { ok: false, reason: 'bad-signature' };

        const mine = await myCode();
        if (receipt.code !== mine) return { ok: false, reason: 'wrong-code' };

        const vid = await visitorId();
        if (receipt.visitorId === vid) return { ok: false, reason: 'own-device' };

        const seen = (await DB().getSetting('redeemed-receipts', [])) || [];
        if (seen.includes(receipt.visitorId)) return { ok: false, reason: 'duplicate' };

        await DB().addAffiliate({
            code: mine,
            direction: 'out',
            status: 'confirmed',
            source: 'receipt',
            visitorId: receipt.visitorId
        });
        await DB().setSetting('redeemed-receipts', seen.concat([receipt.visitorId]));

        let unlocked = [];
        if (window.OmegaAccess) unlocked = await window.OmegaAccess.refreshAffiliateGates();

        return { ok: true, reason: 'credited', unlocked, stats: await stats() };
    }

    /* --------------------------- inbound handling -------------------------- */

    /**
     * Handle ?ref= and ?receipt= on page load. Cleans the URL afterwards so
     * a refresh cannot double-count.
     * Returns { inbound?, redeemed? } describing what happened.
     */
    async function processUrl() {
        const params = new URLSearchParams(window.location.search);
        const ref = params.get('ref');
        const receipt = params.get('receipt');
        const result = {};

        if (ref && isCode(ref)) {
            result.inbound = await registerInbound(ref.trim().toUpperCase());
        }
        if (receipt) {
            result.redeemed = await redeem(receipt);
        }

        if (ref || receipt) {
            params.delete('ref');
            params.delete('receipt');
            const url = new URL(window.location.href);
            url.search = params.toString();
            window.history.replaceState({}, '', url.toString());
        }
        return result;
    }

    /**
     * Record that this device arrived through someone else's code.
     * Returns { code, status, alreadyKnown, self }.
     */
    async function registerInbound(code) {
        const mine = await myCode();
        if (code === mine) return { code, status: 'self', self: true };

        const inbound = await DB().getAffiliates('in');
        const existing = inbound.find((r) => r.code === code);
        if (existing) {
            return { code, status: existing.status, alreadyKnown: true, id: existing.id };
        }

        const id = await DB().addAffiliate({
            code,
            direction: 'in',
            status: 'pending',
            source: 'link',
            visitorId: await visitorId()
        });
        await DB().setSetting('referred-by', code);
        return { code, status: 'pending', alreadyKnown: false, id };
    }

    /**
     * The referred visitor confirms the referral. Produces the receipt the
     * referrer needs, and credits it locally when both are the same device.
     * Returns { ok, reason, token?, link?, code? }.
     */
    async function confirmInbound(code) {
        const target = code ? String(code).trim().toUpperCase() : await DB().getSetting('referred-by', null);
        if (!isCode(target)) return { ok: false, reason: 'no-inbound' };

        const mine = await myCode();
        if (target === mine) return { ok: false, reason: 'own-code' };

        const inbound = await DB().getAffiliates('in');
        let row = inbound.find((r) => r.code === target);
        if (!row) {
            const id = await DB().addAffiliate({
                code: target,
                direction: 'in',
                status: 'confirmed',
                source: 'link',
                visitorId: await visitorId()
            });
            row = { id, code: target, status: 'confirmed' };
        } else if (row.status !== 'confirmed') {
            await DB().confirmAffiliate(row.id);
            row.status = 'confirmed';
        }

        const token = await buildReceipt(target);
        return { ok: true, reason: 'confirmed', code: target, token, link: receiptLink(token) };
    }

    /* -------------------------------- stats -------------------------------- */

    function affiliateRequirement() {
        if (!window.LIBRARY || !window.OmegaAccess) return 3;
        const book = window.LIBRARY.allBooks().find((b) => window.OmegaAccess.modeOf(b) === 'affiliate');
        return book ? window.OmegaAccess.minAffiliates(book) : 3;
    }

    async function stats() {
        const [code, link, all] = await Promise.all([myCode(), myLink(), DB().getAffiliates()]);
        const outbound = all.filter((r) => r.direction === 'out');
        const inbound = all.filter((r) => r.direction === 'in');
        const confirmed = outbound.filter((r) => r.status === 'confirmed').length;
        const pending = outbound.filter((r) => r.status !== 'confirmed').length;
        const need = affiliateRequirement();
        return {
            code,
            link,
            confirmed,
            pending,
            need,
            outbound,
            inbound,
            remaining: Math.max(0, need - confirmed),
            satisfied: confirmed >= need
        };
    }

    /* ------------------------------- helpers ------------------------------- */

    /** QA helper: credit one synthetic confirmed referral on this device. */
    async function simulateReferral() {
        const code = await myCode();
        const fakeVisitor = `sim-${newVisitorId()}`;
        const ts = Date.now();
        const sig = await sign(code, fakeVisitor, ts);
        const token = b64urlEncode(JSON.stringify({ v: 1, code, visitorId: fakeVisitor, ts, sig }));
        return redeem(token);
    }

    /** Wipe every affiliate trace on this device (keeps books unlocked history). */
    async function reset() {
        await DB().clearAffiliates();
        await DB().setSetting('redeemed-receipts', []);
        await DB().setSetting('referred-by', null);
        return stats();
    }

    async function copy(text) {
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(text);
                return true;
            }
        } catch (_) {
            /* fall through to the legacy path */
        }
        try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '');
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand('copy');
            document.body.removeChild(ta);
            return ok;
        } catch (_) {
            return false;
        }
    }

    /** Native share sheet when available, clipboard otherwise. */
    async function share(text, url) {
        if (navigator.share) {
            try {
                await navigator.share({ title: t('aff.title'), text, url });
                return { ok: true, via: 'share' };
            } catch (err) {
                if (err && err.name === 'AbortError') return { ok: false, via: 'share', aborted: true };
            }
        }
        const ok = await copy(url || text);
        return { ok, via: 'clipboard' };
    }

    window.OmegaAffiliate = {
        // identity
        myCode,
        myLink,
        visitorId,
        isCode,
        // inbound / outbound flow
        processUrl,
        registerInbound,
        confirmInbound,
        redeem,
        // receipts
        buildReceipt,
        parseReceipt,
        receiptLink,
        // reporting
        stats,
        affiliateRequirement,
        // utilities
        simulateReferral,
        reset,
        copy,
        share
    };
})();
