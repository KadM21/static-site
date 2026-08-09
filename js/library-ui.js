/* ===================================================================
   Meta-Ω Library — reader chrome & boot  (library.html)
   -------------------------------------------------------------------
   Companion to js/library.js. That file owns the *content*: routing,
   the tree, the gate and the chapter rendering. This one owns the
   *chrome* around it — side panels, notes autosave, bookmarks list,
   the sidebar drawer, reading-progress bar, continue banner, the
   export/import/wipe menu, the theme toggle — and the boot sequence
   that ties everything together.

   Split into two files on purpose: the content renderer changes when
   the book format changes; the chrome changes when the interface does.
   =================================================================== */

(function () {
    'use strict';

    const t = (k, v) => (window.I18N ? window.I18N.t(k, v) : k);
    const DB = () => window.OmegaDB;
    const LIB = () => window.LIBRARY;
    const READER = () => window.OmegaLibraryReader;

    function $(sel) {
        return document.querySelector(sel);
    }

    function esc(s) {
        return String(s == null ? '' : s).replace(
            /[&<>"']/g,
            (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
        );
    }

    function field(obj, base) {
        if (!obj) return '';
        return window.I18N ? window.I18N.field(obj, base) : obj[base];
    }

    function isArabic(text) {
        return /[\u0600-\u06FF]/.test(String(text || ''));
    }

    function dirAttrs(text) {
        return isArabic(text) ? ' dir="rtl" lang="ar"' : '';
    }

    function toast(message, kind) {
        if (window.OmegaAffiliateUI) return window.OmegaAffiliateUI.toast(message, kind);
        console.log(message);
    }

    function kindLabel(chapter) {
        const map = {
            cover: 'reader.cover',
            toc: 'reader.toc',
            intro: 'reader.intro',
            outro: 'reader.outro',
            appendix: 'reader.appendix',
            chapter: 'reader.chapter'
        };
        return t(map[(chapter && chapter.kind) || 'chapter'] || 'reader.chapter');
    }

    /* ------------------------------- panels ------------------------------- */

    function openPanel(id) {
        document.querySelectorAll('.side-panel').forEach((p) => p.classList.remove('is-open'));
        const panel = document.getElementById(id);
        if (panel) panel.classList.add('is-open');
        const bd = $('#panel-backdrop');
        if (bd) bd.classList.add('is-open');
    }

    function closePanels() {
        document.querySelectorAll('.side-panel').forEach((p) => p.classList.remove('is-open'));
        const bd = $('#panel-backdrop');
        if (bd) bd.classList.remove('is-open');
    }

    async function openNotes() {
        const state = READER().current();
        if (!state.bookId || !state.chapterId) return;
        const book = LIB().getBook(state.bookId);
        const chapter = LIB().getChapter(state.bookId, state.chapterId);
        if (!book || !chapter) return;

        const title = $('#notes-title');
        const area = $('#notes-textarea');
        const label = field(chapter, 'title') || kindLabel(chapter);

        if (title) {
            title.textContent = `${t('reader.notesFor')} ${label}`;
            title.setAttribute('dir', isArabic(label) ? 'rtl' : 'auto');
        }
        if (area) {
            area.value = await DB().getNote(book.id, chapter.id);
            area.dataset.book = book.id;
            area.dataset.chapter = chapter.id;
            area.setAttribute('dir', isArabic(label) ? 'rtl' : 'auto');
        }
        openPanel('notes-panel');
        if (area) area.focus();
    }

    async function openBookmarks() {
        const [bookmarks, notes] = await Promise.all([DB().getAllBookmarks(), DB().getAllNotes()]);

        const item = (r, body) => {
            const book = LIB().getBook(r.bookId);
            const chapter = LIB().getChapter(r.bookId, r.chapterId);
            const label = chapter ? field(chapter, 'title') || kindLabel(chapter) : r.title || r.chapterId;
            const bookLabel = book ? field(book, 'title') : r.bookTitle || r.bookId;
            return `
                <button type="button" class="bm-item" data-goto-book="${esc(r.bookId)}"
                        data-goto-chapter="${esc(r.chapterId)}">
                    <iconify-icon icon="${body ? 'lucide:pencil-line' : 'lucide:bookmark'}" width="15"></iconify-icon>
                    <span style="flex:1;min-width:0">
                        <span class="bm-item-title"${dirAttrs(label)}>${esc(label)}</span>
                        <span class="bm-item-book"${dirAttrs(bookLabel)}>${esc(bookLabel)}</span>
                        ${body ? `<span class="bm-item-body"${dirAttrs(body)}>${esc(body)}</span>` : ''}
                    </span>
                </button>`;
        };

        const bmHost = $('#bookmarks-list');
        if (bmHost) {
            bmHost.innerHTML = bookmarks.length
                ? bookmarks.map((r) => item(r, null)).join('')
                : `<p class="bm-empty">${esc(t('reader.noBookmarks'))}</p>`;
        }
        const notesHost = $('#notes-list');
        if (notesHost) {
            notesHost.innerHTML = notes.length
                ? notes.map((r) => item(r, r.body)).join('')
                : `<p class="bm-empty">${esc(t('reader.noNotes'))}</p>`;
        }
        openPanel('bookmarks-panel');
    }

    function wirePanels() {
        document.querySelectorAll('[data-panel-close]').forEach((btn) => btn.addEventListener('click', closePanels));

        const bd = $('#panel-backdrop');
        if (bd) bd.addEventListener('click', closePanels);

        const btnBookmarks = $('#btn-bookmarks');
        if (btnBookmarks) btnBookmarks.addEventListener('click', openBookmarks);

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') closePanels();
        });

        // Notes autosave, debounced.
        const area = $('#notes-textarea');
        if (area) {
            let timer = null;
            area.addEventListener('input', () => {
                const status = $('#notes-status');
                clearTimeout(timer);
                timer = setTimeout(async () => {
                    const book = LIB().getBook(area.dataset.book);
                    const chapter = LIB().getChapter(area.dataset.book, area.dataset.chapter);
                    if (!book || !chapter) return;
                    await DB().setNote(book.id, chapter.id, area.value, {
                        title: field(chapter, 'title') || kindLabel(chapter),
                        bookTitle: field(book, 'title')
                    });
                    if (status) {
                        status.textContent = t('reader.saved');
                        setTimeout(() => {
                            status.textContent = '';
                        }, 1600);
                    }
                }, 500);
            });
        }

        // Bookmark / note rows navigate.
        ['#bookmarks-list', '#notes-list'].forEach((sel) => {
            const host = $(sel);
            if (!host) return;
            host.addEventListener('click', (e) => {
                const row = e.target.closest('[data-goto-book]');
                if (!row) return;
                closePanels();
                READER().navigate(row.dataset.gotoBook, row.dataset.gotoChapter);
            });
        });
    }

    /* ------------------------------- sidebar ------------------------------ */

    function openSidebar() {
        const sb = $('#app-sidebar');
        const bd = $('#sidebar-backdrop');
        if (sb) sb.classList.add('is-open');
        if (bd) bd.classList.add('is-open');
    }

    function closeSidebar() {
        const sb = $('#app-sidebar');
        const bd = $('#sidebar-backdrop');
        if (sb) sb.classList.remove('is-open');
        if (bd) bd.classList.remove('is-open');
    }

    function wireSidebar() {
        const toggle = $('#sidebar-toggle');
        if (toggle) {
            toggle.addEventListener('click', () => {
                const sb = $('#app-sidebar');
                if (sb && sb.classList.contains('is-open')) closeSidebar();
                else openSidebar();
            });
        }
        const bd = $('#sidebar-backdrop');
        if (bd) bd.addEventListener('click', closeSidebar);

        // Selecting a chapter on a narrow screen closes the drawer.
        const tree = $('#book-tree');
        if (tree) {
            tree.addEventListener('click', (e) => {
                if (e.target.closest('.tree-chapter') && window.innerWidth <= 1080) closeSidebar();
            });
        }
    }

    /* --------------------------- reading progress -------------------------- */

    function wireReadingProgress() {
        const bar = $('#reading-progress');
        if (!bar) return;
        const update = () => {
            const h = document.documentElement;
            const max = h.scrollHeight - h.clientHeight;
            bar.style.width = `${max > 0 ? Math.min(100, (h.scrollTop / max) * 100) : 0}%`;
        };
        window.addEventListener('scroll', update, { passive: true });
        window.addEventListener('resize', update);
        update();
    }

    async function wireContinueBanner() {
        const banner = $('#continue-banner');
        if (!banner) return;
        const last = await DB().getSetting('last-read', null);
        if (!last || !last.bookId) return;

        const book = LIB().getBook(last.bookId);
        const chapter = LIB().getChapter(last.bookId, last.chapterId);
        if (!book || !chapter) return;

        const label = field(chapter, 'title') || kindLabel(chapter);
        const text = banner.querySelector('.continue-banner-text');
        if (text) {
            text.textContent = t('reader.continueAt', { title: label });
            text.setAttribute('dir', isArabic(label) ? 'rtl' : 'auto');
        }
        banner.classList.add('is-visible');

        banner.addEventListener('click', (e) => {
            if (e.target.closest('[data-continue-dismiss]')) {
                banner.classList.remove('is-visible');
                return;
            }
            if (e.target.closest('[data-continue-go]')) {
                banner.classList.remove('is-visible');
                READER().navigate(book.id, chapter.id);
            }
        });
    }

    /* --------------------------- global actions --------------------------- */

    function wireGlobalActions() {
        const menuToggle = $('#menu-toggle');
        const menuDrop = $('#menu-drop');
        if (menuToggle && menuDrop) {
            menuToggle.addEventListener('click', (e) => {
                e.stopPropagation();
                menuDrop.classList.toggle('is-open');
            });
            document.addEventListener('click', () => menuDrop.classList.remove('is-open'));
        }

        const btnExport = $('#btn-export');
        if (btnExport) {
            btnExport.addEventListener('click', async () => {
                const data = await DB().exportAll();
                const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = `meta-omega-library-${new Date().toISOString().slice(0, 10)}.json`;
                a.click();
                URL.revokeObjectURL(a.href);
            });
        }

        const btnImport = $('#btn-import');
        const fileInput = $('#file-import');
        if (btnImport && fileInput) {
            btnImport.addEventListener('click', () => fileInput.click());
            fileInput.addEventListener('change', async () => {
                const file = fileInput.files && fileInput.files[0];
                if (!file) return;
                try {
                    await DB().importAll(JSON.parse(await file.text()));
                    toast(t('reader.imported'), 'success');
                    await READER().reload();
                } catch (err) {
                    console.error(err);
                    toast(t('reader.importError'), 'error');
                }
                fileInput.value = '';
            });
        }

        const btnWipe = $('#btn-wipe');
        if (btnWipe) {
            btnWipe.addEventListener('click', async () => {
                if (!window.confirm(t('reader.wipeConfirm'))) return;
                await DB().wipe();
                await READER().reload(true);
            });
        }

        const btnAffiliate = $('#btn-affiliate');
        if (btnAffiliate && window.OmegaAffiliateUI) {
            btnAffiliate.addEventListener('click', () => window.OmegaAffiliateUI.start(null));
        }

        const themeToggle = $('#theme-toggle');
        if (themeToggle) {
            themeToggle.addEventListener('click', () => {
                const dark = document.documentElement.classList.toggle('dark');
                localStorage.setItem('omega-theme', dark ? 'dark' : 'light');
                const icon = $('#theme-icon');
                if (icon) icon.setAttribute('icon', dark ? 'lucide:sun' : 'lucide:moon');
            });
        }
    }

    /* --------------------------------- boot -------------------------------- */

    async function boot() {
        if (!window.LIBRARY || !window.OmegaDB || !window.OmegaAccess || !window.OmegaLibraryReader) {
            console.error('Meta-Ω: required modules missing');
            return;
        }

        if (localStorage.getItem('omega-theme') === 'dark') {
            document.documentElement.classList.add('dark');
            const icon = $('#theme-icon');
            if (icon) icon.setAttribute('icon', 'lucide:sun');
        }

        if (window.I18N) {
            window.I18N.applyDocument();
            window.I18N.wireSwitchers();
        }

        await DB().open();

        // ?ref= / ?receipt= must be consumed before the route is parsed,
        // because processUrl() strips those parameters from the URL.
        let inbound = null;
        if (window.OmegaAffiliate) {
            try {
                inbound = await window.OmegaAffiliate.processUrl();
            } catch (err) {
                console.warn('affiliate url handling failed', err);
            }
        }

        await READER().init();

        wirePanels();
        wireSidebar();
        wireGlobalActions();
        wireReadingProgress();

        const route = READER().parseRoute();
        await READER().open(route.bookId, route.chapterId, route.anchor);
        if (!route.bookId) await wireContinueBanner();

        // Reader chrome delegates the notes button back to this module.
        document.addEventListener('omega:open-notes', openNotes);

        if (inbound && inbound.redeemed && inbound.redeemed.ok) {
            toast(t('aff.confirmed.toast'), 'success');
        }
        if (inbound && inbound.inbound && !inbound.inbound.self) {
            toast(t('aff.referredBy', { code: inbound.inbound.code }), 'success');
            if (window.OmegaAffiliateUI) window.OmegaAffiliateUI.start(null);
        }

        window.addEventListener('popstate', () => {
            const r = READER().parseRoute();
            READER().open(r.bookId, r.chapterId, r.anchor);
        });

        // A newly-granted unlock re-renders the affected book.
        document.addEventListener('omega:unlocked', (e) => {
            const detail = e.detail || {};
            if (detail.bookId) READER().open(detail.bookId, null);
            else READER().reload();
        });

        // Language switch re-renders everything holding translated text.
        document.addEventListener('i18n:change', () => READER().reload());
    }

    window.OmegaReaderUI = { boot, openNotes, openBookmarks, closePanels, closeSidebar };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
})();
