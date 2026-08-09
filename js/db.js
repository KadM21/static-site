/* ===================================================================
   Meta-Ω Library — IndexedDB wrapper  (window.OmegaDB)
   -------------------------------------------------------------------
   Database: omega-library (v1)

   Object stores
   -------------
   progress   key: 'bookId#chapterId'  { key, bookId, chapterId, state, updatedAt }
   bookmarks  key: 'bookId#chapterId'  { key, bookId, chapterId, title, bookTitle, createdAt }
   notes      key: 'bookId#chapterId'  { key, bookId, chapterId, body, updatedAt }
   settings   key: 'key'               { key, value, updatedAt }
   unlocks    key: 'bookId'            { bookId, mode, grantedAt, evidence }
   affiliates key: 'id'  (autoInc)     { id, code, direction, status, createdAt, confirmedAt, source }
   quizzes    key: 'attemptId'         { attemptId, quizId, bookId, score, passed, answers, takenAt }
   purchases  key: 'txid'              { txid, bookId, priceBTC, rateUSD, createdAt, status }

   Everything is device-local. Nothing is uploaded, ever.
   =================================================================== */

(function () {
    'use strict';

    const DB_NAME = 'omega-library';
    const DB_VERSION = 1;
    const STORES = ['progress', 'bookmarks', 'notes', 'settings', 'unlocks', 'affiliates', 'quizzes', 'purchases'];

    let _dbPromise = null;

    function open() {
        if (_dbPromise) return _dbPromise;
        _dbPromise = new Promise((resolve, reject) => {
            let req;
            try {
                req = indexedDB.open(DB_NAME, DB_VERSION);
            } catch (e) {
                reject(e);
                return;
            }
            req.onupgradeneeded = (e) => {
                const db = e.target.result;

                if (!db.objectStoreNames.contains('progress')) {
                    const s = db.createObjectStore('progress', { keyPath: 'key' });
                    s.createIndex('bookId', 'bookId', { unique: false });
                }
                if (!db.objectStoreNames.contains('bookmarks')) {
                    const s = db.createObjectStore('bookmarks', { keyPath: 'key' });
                    s.createIndex('bookId', 'bookId', { unique: false });
                }
                if (!db.objectStoreNames.contains('notes')) {
                    const s = db.createObjectStore('notes', { keyPath: 'key' });
                    s.createIndex('bookId', 'bookId', { unique: false });
                }
                if (!db.objectStoreNames.contains('settings')) {
                    db.createObjectStore('settings', { keyPath: 'key' });
                }
                if (!db.objectStoreNames.contains('unlocks')) {
                    db.createObjectStore('unlocks', { keyPath: 'bookId' });
                }
                if (!db.objectStoreNames.contains('affiliates')) {
                    const s = db.createObjectStore('affiliates', { keyPath: 'id', autoIncrement: true });
                    s.createIndex('code', 'code', { unique: false });
                    s.createIndex('status', 'status', { unique: false });
                    s.createIndex('direction', 'direction', { unique: false });
                }
                if (!db.objectStoreNames.contains('quizzes')) {
                    const s = db.createObjectStore('quizzes', { keyPath: 'attemptId' });
                    s.createIndex('bookId', 'bookId', { unique: false });
                    s.createIndex('quizId', 'quizId', { unique: false });
                }
                if (!db.objectStoreNames.contains('purchases')) {
                    const s = db.createObjectStore('purchases', { keyPath: 'txid' });
                    s.createIndex('bookId', 'bookId', { unique: false });
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
            req.onblocked = () => reject(new Error('IndexedDB upgrade blocked — close other tabs.'));
        });
        return _dbPromise;
    }

    function store(name, mode) {
        return open().then((db) => db.transaction(name, mode).objectStore(name));
    }

    function p(request) {
        return new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    const key = (bookId, chapterId) => `${bookId}#${chapterId}`;

    /* ------------------------------ progress ------------------------------ */

    async function setProgress(bookId, chapterId, state) {
        const s = await store('progress', 'readwrite');
        return p(
            s.put({ key: key(bookId, chapterId), bookId, chapterId, state, updatedAt: Date.now() })
        );
    }

    async function clearProgress(bookId, chapterId) {
        const s = await store('progress', 'readwrite');
        return p(s.delete(key(bookId, chapterId)));
    }

    async function getProgressMap() {
        const s = await store('progress', 'readonly');
        const all = await p(s.getAll());
        const map = new Map();
        all.forEach((r) => map.set(r.key, r.state));
        return map;
    }

    async function getBookProgress(bookId) {
        const s = await store('progress', 'readonly');
        const all = await p(s.index('bookId').getAll(bookId));
        return all;
    }

    /* ----------------------------- bookmarks ------------------------------ */

    async function toggleBookmark(bookId, chapterId, meta) {
        const s = await store('bookmarks', 'readwrite');
        const k = key(bookId, chapterId);
        const existing = await p(s.get(k));
        if (existing) {
            await p(s.delete(k));
            return false;
        }
        await p(
            s.put({
                key: k,
                bookId,
                chapterId,
                title: (meta && meta.title) || '',
                bookTitle: (meta && meta.bookTitle) || '',
                createdAt: Date.now()
            })
        );
        return true;
    }

    async function isBookmarked(bookId, chapterId) {
        const s = await store('bookmarks', 'readonly');
        return !!(await p(s.get(key(bookId, chapterId))));
    }

    async function getAllBookmarks() {
        const s = await store('bookmarks', 'readonly');
        const all = await p(s.getAll());
        return all.sort((a, b) => b.createdAt - a.createdAt);
    }

    /* ------------------------------- notes -------------------------------- */

    async function getNote(bookId, chapterId) {
        const s = await store('notes', 'readonly');
        const r = await p(s.get(key(bookId, chapterId)));
        return r ? r.body : '';
    }

    async function setNote(bookId, chapterId, body, meta) {
        const s = await store('notes', 'readwrite');
        const k = key(bookId, chapterId);
        if (!body || !body.trim()) return p(s.delete(k));
        return p(
            s.put({
                key: k,
                bookId,
                chapterId,
                body,
                title: (meta && meta.title) || '',
                bookTitle: (meta && meta.bookTitle) || '',
                updatedAt: Date.now()
            })
        );
    }

    async function getAllNotes() {
        const s = await store('notes', 'readonly');
        const all = await p(s.getAll());
        return all.sort((a, b) => b.updatedAt - a.updatedAt);
    }

    /* ------------------------------ settings ------------------------------ */

    async function setSetting(k, value) {
        const s = await store('settings', 'readwrite');
        return p(s.put({ key: k, value, updatedAt: Date.now() }));
    }

    async function getSetting(k, fallback = null) {
        const s = await store('settings', 'readonly');
        const r = await p(s.get(k));
        return r ? r.value : fallback;
    }

    /* ------------------------------- unlocks ------------------------------ */

    /**
     * Grant access to a book.
     * @param {string} bookId
     * @param {'free'|'quiz'|'affiliate'|'purchase'|'manual'} mode
     * @param {object} [evidence] score / referral count / txid …
     */
    async function grantUnlock(bookId, mode, evidence) {
        const s = await store('unlocks', 'readwrite');
        return p(s.put({ bookId, mode, evidence: evidence || null, grantedAt: Date.now() }));
    }

    async function getUnlock(bookId) {
        const s = await store('unlocks', 'readonly');
        return (await p(s.get(bookId))) || null;
    }

    async function getAllUnlocks() {
        const s = await store('unlocks', 'readonly');
        return await p(s.getAll());
    }

    async function revokeUnlock(bookId) {
        const s = await store('unlocks', 'readwrite');
        return p(s.delete(bookId));
    }

    /* ------------------------------ affiliates ---------------------------- */

    /**
     * Record a referral event.
     * direction: 'out' = someone I referred · 'in' = the code that referred me
     * status:    'pending' | 'confirmed'
     */
    async function addAffiliate(rec) {
        const s = await store('affiliates', 'readwrite');
        return p(
            s.add({
                code: rec.code,
                direction: rec.direction || 'out',
                status: rec.status || 'pending',
                source: rec.source || 'link',
                visitorId: rec.visitorId || null,
                createdAt: Date.now(),
                confirmedAt: rec.status === 'confirmed' ? Date.now() : null
            })
        );
    }

    async function confirmAffiliate(id) {
        const s = await store('affiliates', 'readwrite');
        const rec = await p(s.get(id));
        if (!rec) return null;
        rec.status = 'confirmed';
        rec.confirmedAt = Date.now();
        await p(s.put(rec));
        return rec;
    }

    async function getAffiliates(direction) {
        const s = await store('affiliates', 'readonly');
        const all = await p(s.getAll());
        const list = direction ? all.filter((r) => r.direction === direction) : all;
        return list.sort((a, b) => b.createdAt - a.createdAt);
    }

    async function countConfirmedReferrals() {
        const all = await getAffiliates('out');
        return all.filter((r) => r.status === 'confirmed').length;
    }

    async function clearAffiliates() {
        const s = await store('affiliates', 'readwrite');
        return p(s.clear());
    }

    /* ------------------------------- quizzes ------------------------------ */

    async function saveQuizAttempt(attempt) {
        const s = await store('quizzes', 'readwrite');
        const rec = {
            attemptId: attempt.attemptId || `${attempt.quizId}-${Date.now()}`,
            quizId: attempt.quizId,
            bookId: attempt.bookId,
            score: attempt.score,
            passed: !!attempt.passed,
            answers: attempt.answers || [],
            takenAt: Date.now()
        };
        await p(s.put(rec));
        return rec;
    }

    async function getQuizAttempts(bookId) {
        const s = await store('quizzes', 'readonly');
        const all = bookId ? await p(s.index('bookId').getAll(bookId)) : await p(s.getAll());
        return all.sort((a, b) => b.takenAt - a.takenAt);
    }

    async function getBestQuizScore(bookId) {
        const all = await getQuizAttempts(bookId);
        return all.reduce((best, a) => Math.max(best, a.score || 0), 0);
    }

    /* ------------------------------ purchases ----------------------------- */

    async function savePurchase(rec) {
        const s = await store('purchases', 'readwrite');
        const row = {
            txid: rec.txid,
            bookId: rec.bookId,
            priceBTC: rec.priceBTC,
            rateUSD: rec.rateUSD || null,
            status: rec.status || 'recorded',
            createdAt: Date.now()
        };
        await p(s.put(row));
        return row;
    }

    async function getPurchases(bookId) {
        const s = await store('purchases', 'readonly');
        const all = bookId ? await p(s.index('bookId').getAll(bookId)) : await p(s.getAll());
        return all.sort((a, b) => b.createdAt - a.createdAt);
    }

    /* --------------------------- export / import -------------------------- */

    async function exportAll() {
        const db = await open();
        const t = db.transaction(STORES, 'readonly');
        const result = {
            _meta: { app: 'Meta-Ω Library', exportedAt: new Date().toISOString(), version: DB_VERSION }
        };
        await Promise.all(
            STORES.map(async (name) => {
                result[name] = await p(t.objectStore(name).getAll());
            })
        );
        return result;
    }

    async function importAll(data) {
        if (!data || !data._meta) throw new Error('Invalid export file');
        const db = await open();
        const t = db.transaction(STORES, 'readwrite');
        STORES.forEach((name) => {
            (data[name] || []).forEach((row) => {
                // autoIncrement store: drop the old id so it re-keys cleanly
                if (name === 'affiliates') {
                    const { id, ...rest } = row;
                    t.objectStore(name).add(rest);
                } else {
                    t.objectStore(name).put(row);
                }
            });
        });
        return new Promise((res, rej) => {
            t.oncomplete = () => res(true);
            t.onerror = () => rej(t.error);
        });
    }

    async function wipe() {
        const db = await open();
        const t = db.transaction(STORES, 'readwrite');
        STORES.forEach((n) => t.objectStore(n).clear());
        return new Promise((res, rej) => {
            t.oncomplete = () => res(true);
            t.onerror = () => rej(t.error);
        });
    }

    window.OmegaDB = {
        open,
        // progress
        setProgress, clearProgress, getProgressMap, getBookProgress,
        // bookmarks
        toggleBookmark, isBookmarked, getAllBookmarks,
        // notes
        getNote, setNote, getAllNotes,
        // settings
        setSetting, getSetting,
        // unlocks
        grantUnlock, getUnlock, getAllUnlocks, revokeUnlock,
        // affiliates
        addAffiliate, confirmAffiliate, getAffiliates, countConfirmedReferrals, clearAffiliates,
        // quizzes
        saveQuizAttempt, getQuizAttempts, getBestQuizScore,
        // purchases
        savePurchase, getPurchases,
        // data management
        exportAll, importAll, wipe
    };

    // Backwards-compatible alias for anything still referencing the old name.
    window.W5DDB = window.OmegaDB;
})();
