/* ===================================================================
   js/main.js — landing-page controller (index.html)
   -------------------------------------------------------------------
   Responsibilities
     · header behaviour: scroll state, mega menu, mobile accordions
     · theme toggle (localStorage 'omega-theme')
     · i18n boot: English default, browser-language detection, RTL
     · renders the book library grid from window.LIBRARY (generated)
     · renders the hero series card, mega-menu series list, roadmap
     · mounts the affiliate panel (OmegaAffiliateUI.mount)
     · demo entry points for the QCM wizard and the Bitcoin guide
     · reveal-on-scroll, back-to-top

   Everything that reads content comes from window.LIBRARY, so dropping
   new markdown into content/<series>/<book-NN>/ and re-running
   `node tools/build-books.mjs` extends this page with no edits here.
   =================================================================== */

(function () {
    'use strict';

    /* ------------------------------------------------------------------
       small helpers
       ------------------------------------------------------------------ */

    const $ = (sel, root) => (root || document).querySelector(sel);
    const $$ = (sel, root) => Array.prototype.slice.call((root || document).querySelectorAll(sel));

    function esc(str) {
        return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[c]));
    }

    const I18N = () => window.I18N;
    const t = (key, vars) => (I18N() ? I18N().t(key, vars) : key);

    /** Localised field with graceful fallback to the Arabic source. */
    function field(obj, base) {
        if (!obj) return '';
        if (I18N() && I18N().field) return I18N().field(obj, base);
        return obj[base] || '';
    }

    const AR_RANGE = /[\u0600-\u06FF]/;
    const isArabic = (s) => AR_RANGE.test(String(s || ''));

    /** Per-element direction so Arabic titles read correctly inside an LTR page. */
    function dirAttrs(text) {
        return isArabic(text) ? ' dir="rtl" lang="ar"' : '';
    }

    function num(n) {
        return I18N() && I18N().formatNumber ? I18N().formatNumber(n) : String(n);
    }

    /* ------------------------------------------------------------------
       1 · header: scroll state
       ------------------------------------------------------------------ */

    function wireHeaderScroll() {
        const header = $('#site-header');
        if (!header) return;
        const onScroll = () => {
            header.classList.toggle('is-scrolled', window.scrollY > 8);
        };
        onScroll();
        window.addEventListener('scroll', onScroll, { passive: true });
    }

    /* ------------------------------------------------------------------
       2 · header: mega menu
       ------------------------------------------------------------------ */

    let openMegaKey = null;

    function closeMega() {
        openMegaKey = null;
        const root = $('#mega-root');
        if (root) root.classList.remove('is-open');
        $$('.mega-panel').forEach((p) => p.classList.remove('is-open'));
        $$('[data-mega]').forEach((b) => b.classList.remove('is-active'));
        const back = $('#mega-backdrop');
        if (back) back.classList.add('hidden');
    }

    function openMega(key) {
        const root = $('#mega-root');
        const panel = $('[data-mega-panel="' + key + '"]');
        if (!root || !panel) return;
        openMegaKey = key;
        root.classList.add('is-open');
        $$('.mega-panel').forEach((p) => p.classList.toggle('is-open', p === panel));
        $$('[data-mega]').forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-mega') === key));
        const back = $('#mega-backdrop');
        if (back) back.classList.remove('hidden');
    }

    function wireMega() {
        $$('[data-mega]').forEach((btn) => {
            const key = btn.getAttribute('data-mega');
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (openMegaKey === key) closeMega();
                else openMega(key);
            });
        });

        const back = $('#mega-backdrop');
        if (back) back.addEventListener('click', closeMega);

        document.addEventListener('click', (e) => {
            if (!openMegaKey) return;
            if (e.target.closest('#mega-root') || e.target.closest('[data-mega]')) return;
            closeMega();
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') closeMega();
        });

        // close when a link inside the mega menu is followed
        const root = $('#mega-root');
        if (root) root.addEventListener('click', (e) => {
            if (e.target.closest('a')) closeMega();
        });
    }

    /* ------------------------------------------------------------------
       3 · header: mobile menu + accordions
       ------------------------------------------------------------------ */

    function wireMobileMenu() {
        const toggle = $('#mobile-toggle');
        const menu = $('#mobile-menu');
        if (!toggle || !menu) return;

        toggle.addEventListener('click', () => {
            const open = menu.classList.toggle('is-open');
            toggle.classList.toggle('is-active', open);
            const icon = toggle.querySelector('iconify-icon');
            if (icon) icon.setAttribute('icon', open ? 'lucide:x' : 'lucide:menu');
        });

        menu.addEventListener('click', (e) => {
            const acc = e.target.closest('[data-accordion]');
            if (acc) {
                acc.closest('.mobile-accordion').classList.toggle('is-open');
                return;
            }
            if (e.target.closest('a')) {
                menu.classList.remove('is-open');
                toggle.classList.remove('is-active');
                const icon = toggle.querySelector('iconify-icon');
                if (icon) icon.setAttribute('icon', 'lucide:menu');
            }
        });
    }

    /* ------------------------------------------------------------------
       4 · theme
       ------------------------------------------------------------------ */

    const THEME_KEY = 'omega-theme';

    function applyTheme(mode) {
        const dark = mode === 'dark';
        document.documentElement.classList.toggle('dark', dark);
        const icon = $('#theme-icon');
        if (icon) icon.setAttribute('icon', dark ? 'lucide:moon' : 'lucide:sun');
    }

    function wireTheme() {
        let stored = null;
        try {
            stored = localStorage.getItem(THEME_KEY);
            // migrate the old key from the course-era site
            if (!stored) {
                const legacy = localStorage.getItem('w5d-theme');
                if (legacy) {
                    stored = legacy;
                    localStorage.setItem(THEME_KEY, legacy);
                }
            }
        } catch (_) { /* private mode */ }

        const prefersDark = window.matchMedia
            && window.matchMedia('(prefers-color-scheme: dark)').matches;
        applyTheme(stored || (prefersDark ? 'dark' : 'light'));

        const btn = $('#theme-toggle');
        if (!btn) return;
        btn.addEventListener('click', () => {
            const next = document.documentElement.classList.contains('dark') ? 'light' : 'dark';
            applyTheme(next);
            try { localStorage.setItem(THEME_KEY, next); } catch (_) { /* ignore */ }
        });
    }

    /* ------------------------------------------------------------------
       5 · content rendering — data comes from window.LIBRARY
       ------------------------------------------------------------------ */

    const LIB = () => window.LIBRARY;
    const ACCESS = () => window.OmegaAccess;

    function seriesList() {
        const lib = LIB();
        return lib && Array.isArray(lib.series) ? lib.series : [];
    }

    function allBooks() {
        const lib = LIB();
        if (lib && typeof lib.allBooks === 'function') return lib.allBooks();
        return seriesList().reduce((acc, s) => acc.concat(s.books || []), []);
    }

    /** Readable = every part except the pure front matter markers. */
    function chapterCount(book) {
        return (book.chapters || []).filter((c) => c.kind === 'chapter').length
            || (book.chapters || []).length;
    }

    function readyCount(book) {
        return (book.chapters || []).filter((c) => c.status === 'available').length;
    }

    function trackLabel(track) {
        const keys = { foundation: 'track.foundation', systems: 'track.systems', ethics: 'track.ethics' };
        return keys[track] ? t(keys[track]) : track || '';
    }

    /* ---------- hero stats ---------- */

    function renderStats() {
        const books = allBooks();
        const chapters = books.reduce((sum, b) => sum + chapterCount(b), 0);
        const sb = $('#stat-books');
        const sc = $('#stat-chapters');
        if (sb) sb.textContent = num(books.length);
        if (sc) sc.textContent = num(chapters);
    }

    /* ---------- hero series card ---------- */

    function renderHeroSeries() {
        const host = $('#hero-series');
        if (!host) return;
        const series = seriesList()[0];
        if (!series) { host.innerHTML = ''; return; }

        const title = field(series, 'title');
        const subtitle = field(series, 'subtitle');
        const books = series.books || [];

        const rows = books.map((book) => {
            const meta = ACCESS() ? ACCESS().modeMeta(book.access && book.access.mode) : null;
            const bTitle = field(book, 'title');
            return `
                <a class="mega-item" href="library.html?book=${esc(book.id)}&chapter=cover">
                    <span class="mega-item-icon">${esc(book.code || book.number)}</span>
                    <span class="min-w-0">
                        <span class="block truncate text-sm font-bold"${dirAttrs(bTitle)}>${esc(bTitle)}</span>
                        <span class="mt-0.5 flex items-center gap-2 text-xs text-slate-500">
                            <span class="access-badge ${meta ? esc(meta.badge) : ''}">
                                <iconify-icon icon="${meta ? esc(meta.icon) : 'lucide:book'}" width="12"></iconify-icon>
                                ${meta ? esc(t(meta.label)) : ''}
                            </span>
                            <span>${esc(t('library.chapters', { n: num(chapterCount(book)) }))}</span>
                        </span>
                    </span>
                </a>`;
        }).join('');

        host.innerHTML = `
            <div class="rounded-3xl border border-slate-200 bg-white p-5 shadow-xl dark:border-white/10 dark:bg-white/5 sm:p-6">
                <div class="flex items-start gap-3">
                    <span class="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-brand-500 text-xl font-extrabold text-white">
                        ${esc(series.code || 'Ω')}
                    </span>
                    <div class="min-w-0">
                        <h2 class="text-base font-extrabold leading-snug"${dirAttrs(title)}>${esc(title)}</h2>
                        <p class="mt-1 text-xs text-slate-500"${dirAttrs(subtitle)}>${esc(subtitle)}</p>
                    </div>
                </div>
                <div class="omega-divider my-4"></div>
                <div class="space-y-1">${rows}</div>
                <p class="mt-4 flex items-center gap-1.5 text-[11px] text-slate-400">
                    <iconify-icon icon="lucide:badge-check" width="13"></iconify-icon>
                    ${esc(series.publisher || '')} · ${esc(series.verified || '')}
                </p>
            </div>`;
    }

    /* ---------- mega menu + mobile series lists ---------- */

    function renderSeriesMenus() {
        const items = seriesList().reduce((acc, s) => acc.concat(s.books || []), []).map((book) => {
            const meta = ACCESS() ? ACCESS().modeMeta(book.access && book.access.mode) : null;
            const bTitle = field(book, 'title');
            return `
                <a class="mega-item" href="library.html?book=${esc(book.id)}&chapter=cover">
                    <span class="mega-item-icon">
                        <iconify-icon icon="${meta ? esc(meta.icon) : 'lucide:book'}" width="18"></iconify-icon>
                    </span>
                    <span class="min-w-0">
                        <span class="block text-sm font-bold"${dirAttrs(bTitle)}>${esc(bTitle)}</span>
                        <span class="block text-xs text-slate-500">
                            ${esc(t('library.book', { n: num(book.number) }))} ·
                            ${esc(t('library.chapters', { n: num(chapterCount(book)) }))}
                        </span>
                    </span>
                </a>`;
        }).join('');

        const mega = $('#mega-panel-series');
        if (mega) mega.innerHTML = items;
        const mobile = $('#mobile-series');
        if (mobile) mobile.innerHTML = items;
    }

    /* ---------- library grid ---------- */

    async function renderLibraryGrid() {
        const host = $('#library-grid');
        if (!host) return;
        const books = allBooks();
        if (!books.length) {
            host.innerHTML = `<p class="col-span-full text-center text-sm text-slate-500">${esc(t('reader.noResults'))}</p>`;
            return;
        }

        const cards = [];
        for (const book of books) {
            let verdict = { allowed: true, mode: 'free' };
            if (ACCESS()) {
                try { verdict = await ACCESS().evaluate(book); } catch (_) { /* keep default */ }
            }
            cards.push(bookCardMarkup(book, verdict));
        }
        host.innerHTML = cards.join('');
    }

    function bookCardMarkup(book, verdict) {
        const meta = ACCESS() ? ACCESS().modeMeta(verdict.mode) : null;
        const title = field(book, 'title');
        const subtitle = field(book, 'subtitle');
        const summary = field(book, 'summary');
        const total = chapterCount(book);
        const ready = readyCount(book);
        const pct = total ? Math.round((ready / (book.chapters || []).length) * 100) : 0;
        const unlocked = verdict.allowed;

        const badge = unlocked
            ? `<span class="access-badge ${meta ? esc(meta.badge) : 'access-free'}">
                   <iconify-icon icon="${meta ? esc(meta.icon) : 'lucide:unlock'}" width="12"></iconify-icon>
                   ${meta ? esc(t(meta.label)) : esc(t('common.free'))}
               </span>`
            : `<span class="access-badge access-locked">
                   <iconify-icon icon="lucide:lock" width="12"></iconify-icon>
                   ${esc(t('library.locked'))}
               </span>`;

        const cta = unlocked
            ? `<a class="omega-btn omega-btn-primary omega-btn-sm" href="library.html?book=${esc(book.id)}&chapter=cover">
                   <span>${esc(t('library.open'))}</span>
                   <iconify-icon class="omega-flip" icon="lucide:arrow-right" width="15"></iconify-icon>
               </a>`
            : `<a class="omega-btn omega-btn-outline omega-btn-sm" href="library.html?book=${esc(book.id)}">
                   <iconify-icon icon="${meta ? esc(meta.icon) : 'lucide:lock'}" width="15"></iconify-icon>
                   <span>${esc(t('library.unlock'))}</span>
               </a>`;

        return `
            <article class="book-card reveal is-visible">
                <div class="book-card-head">
                    <span class="book-card-code">${esc(book.code || book.number)}</span>
                    ${badge}
                </div>

                <h3 class="book-card-title"${dirAttrs(title)}>${esc(title)}</h3>
                <p class="book-card-sub"${dirAttrs(subtitle)}>${esc(subtitle)}</p>
                <p class="book-card-summary"${dirAttrs(summary)}>${esc(summary)}</p>

                <div class="book-progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">
                    <div class="book-progress-bar" style="width:${pct}%"></div>
                </div>

                <div class="book-card-meta">
                    <span class="track-pill track-${esc(book.track || 'foundation')}">${esc(trackLabel(book.track))}</span>
                    <span>${esc(t('library.chapters', { n: num(total) }))}</span>
                    <span>${esc(t('library.ready', { n: num(ready) }))}</span>
                    <span>${esc(t('library.hours', { n: num(book.hours || 0) }))}</span>
                </div>

                <div class="book-card-foot">${cta}</div>
            </article>`;
    }

    /* ---------- roadmap ---------- */

    function renderRoadmap() {
        const host = $('#roadmap-grid');
        if (!host) return;
        const books = allBooks();
        const chapters = books.reduce((acc, b) => acc.concat(b.chapters || []), []);
        const delivered = chapters.filter((c) => c.status === 'available').length;
        const upcoming = chapters.filter((c) => c.status !== 'available').length;

        const cards = [
            { key: 'roadmap.delivered', icon: 'lucide:check-circle-2', value: delivered, cls: 'access-free' },
            { key: 'roadmap.structured', icon: 'lucide:layout-list', value: chapters.length, cls: 'access-quiz' },
            { key: 'roadmap.upcoming', icon: 'lucide:clock', value: upcoming, cls: 'access-affiliate' }
        ];

        host.innerHTML = cards.map((c) => `
            <article class="access-card reveal is-visible">
                <span class="access-card-icon ${c.cls}">
                    <iconify-icon icon="${c.icon}" width="20"></iconify-icon>
                </span>
                <p class="mt-4 text-3xl font-extrabold">${esc(num(c.value))}</p>
                <h3 class="mt-1 text-sm font-bold text-slate-500">${esc(t(c.key))}</h3>
            </article>`).join('');
    }

    /* ------------------------------------------------------------------
       6 · affiliate panel + demo gate entry points
       ------------------------------------------------------------------ */

    function mountAffiliate() {
        const host = $('#affiliate-mount');
        if (host && window.OmegaAffiliateUI) window.OmegaAffiliateUI.mount(host);
    }

    function wireDemos() {
        document.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-demo]');
            if (!btn) return;
            const kind = btn.getAttribute('data-demo');
            const books = allBooks();

            if (kind === 'quiz') {
                const book = books.find((b) => b.access && b.access.mode === 'quiz') || books[1] || books[0];
                if (book && window.OmegaQuiz) window.OmegaQuiz.start(book);
                return;
            }
            if (kind === 'purchase') {
                const book = books.find((b) => b.access && b.access.mode === 'purchase') || books[books.length - 1];
                if (book && window.OmegaBitcoin) window.OmegaBitcoin.start(book);
            }
        });
    }

    /** Live BTC price strip under the access cards. */
    async function renderBtcRate() {
        const el = $('#home-btc-rate');
        if (!el || !window.OmegaBitcoin) return;
        el.removeAttribute('data-i18n');
        el.textContent = t('btc.fetching');
        try {
            const rate = await window.OmegaBitcoin.getRate();
            el.textContent = '1 BTC ≈ ' + num(Math.round(rate.usd)) + ' USD';
        } catch (_) {
            el.textContent = t('btc.error');
        }
    }

    /* ------------------------------------------------------------------
       7 · reveal on scroll + back to top
       ------------------------------------------------------------------ */

    function wireReveal() {
        const items = $$('.reveal');
        if (!items.length) return;
        if (!('IntersectionObserver' in window)) {
            items.forEach((el) => el.classList.add('is-visible'));
            return;
        }
        const io = new IntersectionObserver((entries) => {
            entries.forEach((entry) => {
                if (entry.isIntersecting) {
                    entry.target.classList.add('is-visible');
                    io.unobserve(entry.target);
                }
            });
        }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
        items.forEach((el) => io.observe(el));
    }

    function wireBackToTop() {
        const btn = $('#back-to-top');
        if (!btn) return;
        const onScroll = () => btn.classList.toggle('is-visible', window.scrollY > 520);
        onScroll();
        window.addEventListener('scroll', onScroll, { passive: true });
        btn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
    }

    /* ------------------------------------------------------------------
       8 · boot
       ------------------------------------------------------------------ */

    async function renderAll() {
        renderStats();
        renderHeroSeries();
        renderSeriesMenus();
        renderRoadmap();
        await renderLibraryGrid();
        wireReveal();
    }

    async function boot() {
        wireTheme();

        if (window.I18N) {
            window.I18N.applyDocument();
            window.I18N.wireSwitchers();
        }

        wireHeaderScroll();
        wireMega();
        wireMobileMenu();
        wireBackToTop();
        wireDemos();

        // footer year, resolved through i18n interpolation
        const rights = $('#footer-rights');
        if (rights) rights.setAttribute('data-i18n-vars', JSON.stringify({ year: new Date().getFullYear() }));

        if (window.OmegaDB) {
            try { await window.OmegaDB.open(); } catch (_) { /* fall back to locked state */ }
        }

        // must run before anything reads the URL: it strips ?ref= / ?receipt=
        if (window.OmegaAffiliate) {
            try { await window.OmegaAffiliate.processUrl(); } catch (_) { /* ignore */ }
        }

        await renderAll();
        mountAffiliate();
        renderBtcRate();

        // re-render every localised surface when the language changes
        window.addEventListener('i18n:change', () => {
            renderAll();
            renderBtcRate();
        });

        // An unlock anywhere refreshes the grid badges. These are dispatched
        // on `document`, so listen there — a non-bubbling CustomEvent sent to
        // document never reaches window.
        document.addEventListener('omega:unlocked', () => { renderLibraryGrid(); });
        document.addEventListener('omega:affiliate-change', () => { renderLibraryGrid(); });
        // Signing in can unlock books the server already knows about.
        window.addEventListener('omega:auth-change', () => { renderLibraryGrid(); });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }

    window.OmegaHome = { render: renderAll, closeMega };
})();
