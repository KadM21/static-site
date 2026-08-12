/* ===================================================================
   Meta-Ω Library — access control  (window.OmegaAccess)
   -------------------------------------------------------------------
   The series-wide unlocking strategy, evaluated per book:

     Book 1  → free
     Book 2  → QCM wizard  (pass score from the quiz JSON, default 70%)
     Book 3  → affiliates  (N confirmed referrals, default 3)
     Book 4+ → purchase    (1 BTC, live rate via the Binance public API)

   Each book's rule comes from data/library.js (`book.access`), which is
   generated from content/<series>/series.json → accessStrategy[].
   The rule for a book beyond the declared list repeats the last entry,
   so "book 4 and so on" needs no extra configuration.

   Everything is device-local: an unlock is a row in IndexedDB.
   This is a static site — treat these gates as UX, not as security.
   =================================================================== */

(function () {
    'use strict';

    const DB = () => window.OmegaDB;
    const t = (k, v) => (window.I18N ? window.I18N.t(k, v) : k);

    /* --------------------------- rule resolution --------------------------- */

    function ruleFor(book) {
        if (!book) return { mode: 'free' };
        if (book.access && book.access.mode) return book.access;
        // Fall back to the series strategy, repeating the last rule.
        const series = window.LIBRARY && window.LIBRARY.getSeries(book.seriesId);
        const strat = (series && series.accessStrategy) || [{ mode: 'free' }];
        const idx = Math.min(book.number, strat.length) - 1;
        return strat[Math.max(0, idx)];
    }

    function passScore(book) {
        const r = ruleFor(book);
        return r.passScore || 70;
    }

    function minAffiliates(book) {
        const r = ruleFor(book);
        return r.minAffiliates || 3;
    }

    function priceBTC(book) {
        const r = ruleFor(book);
        return r.priceBTC != null ? r.priceBTC : 1;
    }

    /* ------------------------------ evaluation ---------------------------- */

    /**
     * Evaluate whether the current device may read a book.
     * @returns {Promise<{
     *   allowed: boolean, mode: string, reason: string,
     *   unlock: object|null, progress: {have:number, need:number}|null,
     *   rule: object
     * }>}
     */
    async function evaluate(book) {
        const rule = ruleFor(book);
        const mode = rule.mode || 'free';

        if (mode === 'free') {
            return { allowed: true, mode, reason: 'free', unlock: null, progress: null, rule };
        }

        // An explicit unlock row always wins.
        const unlock = await DB().getUnlock(book.id);
        if (unlock) {
            return { allowed: true, mode, reason: 'unlocked', unlock, progress: null, rule };
        }

        if (mode === 'quiz') {
            const best = await DB().getBestQuizScore(book.id);
            const need = passScore(book);
            if (best >= need) {
                // Self-heal: the attempt passed but the unlock row is missing.
                await DB().grantUnlock(book.id, 'quiz', { score: best });
                return {
                    allowed: true,
                    mode,
                    reason: 'quiz-passed',
                    unlock: await DB().getUnlock(book.id),
                    progress: { have: best, need },
                    rule
                };
            }
            return { allowed: false, mode, reason: 'quiz-required', unlock: null, progress: { have: best, need }, rule };
        }

        if (mode === 'affiliate') {
            const have = await DB().countConfirmedReferrals();
            const need = minAffiliates(book);
            if (have >= need) {
                await DB().grantUnlock(book.id, 'affiliate', { referrals: have });
                return {
                    allowed: true,
                    mode,
                    reason: 'affiliates-met',
                    unlock: await DB().getUnlock(book.id),
                    progress: { have, need },
                    rule
                };
            }
            return { allowed: false, mode, reason: 'affiliates-required', unlock: null, progress: { have, need }, rule };
        }

        if (mode === 'purchase') {
            const purchases = await DB().getPurchases(book.id);
            if (purchases.length) {
                await DB().grantUnlock(book.id, 'purchase', { txid: purchases[0].txid });
                return {
                    allowed: true,
                    mode,
                    reason: 'purchased',
                    unlock: await DB().getUnlock(book.id),
                    progress: null,
                    rule
                };
            }
            return {
                allowed: false,
                mode,
                reason: 'purchase-required',
                unlock: null,
                progress: { have: 0, need: priceBTC(book) },
                rule
            };
        }

        // Unknown mode → fail closed but explain.
        return { allowed: false, mode, reason: 'unknown-mode', unlock: null, progress: null, rule };
    }

    /** Cheap synchronous label for list rendering (no DB round-trip). */
    function modeOf(book) {
        return ruleFor(book).mode || 'free';
    }

    function modeMeta(mode) {
        return (
            {
                free: { icon: 'lucide:unlock', badge: 'access-free', label: 'access.free.name' },
                quiz: { icon: 'lucide:list-checks', badge: 'access-quiz', label: 'access.quiz.name' },
                affiliate: { icon: 'lucide:users', badge: 'access-affiliate', label: 'access.affiliate.name' },
                purchase: { icon: 'lucide:bitcoin', badge: 'access-purchase', label: 'access.purchase.name' }
            }[mode] || { icon: 'lucide:lock', badge: 'access-locked', label: 'library.locked' }
        );
    }

    /** Human sentence describing the rule for a book, localized. */
    function ruleSentence(book) {
        const mode = modeOf(book);
        if (mode === 'free') return t('access.free.rule');
        if (mode === 'quiz') return t('access.quiz.rule');
        if (mode === 'affiliate') return t('access.affiliate.rule', { n: minAffiliates(book) });
        if (mode === 'purchase') return t('access.purchase.rule', { price: priceBTC(book) });
        return t('library.locked');
    }

    /* ------------------------------- granting ----------------------------- */

    async function grantFromQuiz(book, score) {
        await DB().grantUnlock(book.id, 'quiz', { score });
        return evaluate(book);
    }

    async function grantFromAffiliates(book) {
        const have = await DB().countConfirmedReferrals();
        if (have < minAffiliates(book)) return evaluate(book);
        await DB().grantUnlock(book.id, 'affiliate', { referrals: have });
        return evaluate(book);
    }

    async function grantFromPurchase(book, txid, rateUSD) {
        await DB().savePurchase({ txid, bookId: book.id, priceBTC: priceBTC(book), rateUSD });
        await DB().grantUnlock(book.id, 'purchase', { txid });
        return evaluate(book);
    }

    /**
     * Re-check every affiliate-gated book. Called after a referral is
     * confirmed so newly-satisfied books unlock immediately.
     */
    async function refreshAffiliateGates() {
        if (!window.LIBRARY) return [];
        const granted = [];
        for (const book of window.LIBRARY.allBooks()) {
            if (modeOf(book) !== 'affiliate') continue;
            const before = await DB().getUnlock(book.id);
            if (before) continue;
            const res = await evaluate(book);
            if (res.allowed) granted.push(book);
        }
        return granted;
    }

    window.OmegaAccess = {
        ruleFor, modeOf, modeMeta, ruleSentence,
        passScore, minAffiliates, priceBTC,
        evaluate,
        grantFromQuiz, grantFromAffiliates, grantFromPurchase,
        refreshAffiliateGates
    };
})();
