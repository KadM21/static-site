/* ===================================================================
   W5D Academy — IndexedDB wrapper
   Stores:
     - progress   : { lessonId, sectionId, state ('started'|'completed'), updatedAt }
     - bookmarks  : { lessonId, sectionId, createdAt, note }
     - notes      : { lessonId, body, updatedAt }
     - settings   : { key, value }   (single-row records like 'last-position', 'theme')
   Public API:
     W5DDB.open() -> Promise<db>
     W5DDB.setProgress(sectionId, lessonId, state)
     W5DDB.getProgressMap() -> Map<'sec#lesson', state>
     W5DDB.toggleBookmark(sectionId, lessonId)
     W5DDB.isBookmarked(sectionId, lessonId)
     W5DDB.getAllBookmarks()
     W5DDB.getNote(lessonId) / setNote(lessonId, body)
     W5DDB.setSetting(key, value) / getSetting(key)
     W5DDB.exportAll() / importAll(json)
     W5DDB.wipe()
   =================================================================== */

(function () {
    'use strict';

    const DB_NAME = 'w5d-academy';
    const DB_VERSION = 1;

    let _dbPromise = null;

    function open() {
        if (_dbPromise) return _dbPromise;
        _dbPromise = new Promise((resolve, reject) => {
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains('progress')) {
                    const s = db.createObjectStore('progress', { keyPath: 'lessonKey' });
                    s.createIndex('sectionId', 'sectionId', { unique: false });
                }
                if (!db.objectStoreNames.contains('bookmarks')) {
                    db.createObjectStore('bookmarks', { keyPath: 'lessonKey' });
                }
                if (!db.objectStoreNames.contains('notes')) {
                    db.createObjectStore('notes', { keyPath: 'lessonKey' });
                }
                if (!db.objectStoreNames.contains('settings')) {
                    db.createObjectStore('settings', { keyPath: 'key' });
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        return _dbPromise;
    }

    function tx(storeName, mode) {
        return open().then((db) => {
            const t = db.transaction(storeName, mode);
            return t.objectStore(storeName);
        });
    }

    function promisify(request) {
        return new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    function key(sectionId, lessonId) {
        return `${sectionId}#${lessonId}`;
    }

    // ---------- Progress ----------
    async function setProgress(sectionId, lessonId, state) {
        const store = await tx('progress', 'readwrite');
        return promisify(store.put({
            lessonKey: key(sectionId, lessonId),
            sectionId,
            lessonId,
            state,
            updatedAt: Date.now()
        }));
    }

    async function getProgressMap() {
        const store = await tx('progress', 'readonly');
        const all = await promisify(store.getAll());
        const map = new Map();
        all.forEach((r) => map.set(r.lessonKey, r.state));
        return map;
    }

    async function clearProgress(sectionId, lessonId) {
        const store = await tx('progress', 'readwrite');
        return promisify(store.delete(key(sectionId, lessonId)));
    }

    // ---------- Bookmarks ----------
    async function toggleBookmark(sectionId, lessonId, meta) {
        const store = await tx('bookmarks', 'readwrite');
        const k = key(sectionId, lessonId);
        const existing = await promisify(store.get(k));
        if (existing) {
            await promisify(store.delete(k));
            return false;
        }
        await promisify(store.put({
            lessonKey: k,
            sectionId,
            lessonId,
            title: meta ? meta.title : '',
            sectionTitle: meta ? meta.sectionTitle : '',
            createdAt: Date.now()
        }));
        return true;
    }

    async function isBookmarked(sectionId, lessonId) {
        const store = await tx('bookmarks', 'readonly');
        const r = await promisify(store.get(key(sectionId, lessonId)));
        return !!r;
    }

    async function getAllBookmarks() {
        const store = await tx('bookmarks', 'readonly');
        const all = await promisify(store.getAll());
        return all.sort((a, b) => b.createdAt - a.createdAt);
    }

    // ---------- Notes ----------
    async function getNote(sectionId, lessonId) {
        const store = await tx('notes', 'readonly');
        const r = await promisify(store.get(key(sectionId, lessonId)));
        return r ? r.body : '';
    }

    async function setNote(sectionId, lessonId, body) {
        const store = await tx('notes', 'readwrite');
        if (!body || !body.trim()) {
            return promisify(store.delete(key(sectionId, lessonId)));
        }
        return promisify(store.put({
            lessonKey: key(sectionId, lessonId),
            sectionId,
            lessonId,
            body,
            updatedAt: Date.now()
        }));
    }

    async function getAllNotes() {
        const store = await tx('notes', 'readonly');
        const all = await promisify(store.getAll());
        return all.sort((a, b) => b.updatedAt - a.updatedAt);
    }

    // ---------- Settings ----------
    async function setSetting(k, value) {
        const store = await tx('settings', 'readwrite');
        return promisify(store.put({ key: k, value, updatedAt: Date.now() }));
    }

    async function getSetting(k) {
        const store = await tx('settings', 'readonly');
        const r = await promisify(store.get(k));
        return r ? r.value : null;
    }

    // ---------- Export / Import / Wipe ----------
    async function exportAll() {
        const [progress, bookmarks, notes, settings] = await Promise.all([
            (await tx('progress', 'readonly')).getAll(),
            (await tx('bookmarks', 'readonly')).getAll(),
            (await tx('notes', 'readonly')).getAll(),
            (await tx('settings', 'readonly')).getAll()
        ].map((req) => promisify(req)));

        return {
            _meta: { app: 'W5D Academy', exportedAt: new Date().toISOString(), version: 1 },
            progress, bookmarks, notes, settings
        };
    }

    async function importAll(data) {
        if (!data || !data._meta) throw new Error('Invalid export file');
        const db = await open();
        const t = db.transaction(['progress', 'bookmarks', 'notes', 'settings'], 'readwrite');
        (data.progress || []).forEach((r) => t.objectStore('progress').put(r));
        (data.bookmarks || []).forEach((r) => t.objectStore('bookmarks').put(r));
        (data.notes || []).forEach((r) => t.objectStore('notes').put(r));
        (data.settings || []).forEach((r) => t.objectStore('settings').put(r));
        return new Promise((res, rej) => {
            t.oncomplete = () => res(true);
            t.onerror = () => rej(t.error);
        });
    }

    async function wipe() {
        const db = await open();
        const t = db.transaction(['progress', 'bookmarks', 'notes', 'settings'], 'readwrite');
        ['progress', 'bookmarks', 'notes', 'settings'].forEach((n) => t.objectStore(n).clear());
        return new Promise((res, rej) => {
            t.oncomplete = () => res(true);
            t.onerror = () => rej(t.error);
        });
    }

    // Expose
    window.W5DDB = {
        open,
        setProgress, getProgressMap, clearProgress,
        toggleBookmark, isBookmarked, getAllBookmarks,
        getNote, setNote, getAllNotes,
        setSetting, getSetting,
        exportAll, importAll, wipe
    };
})();
