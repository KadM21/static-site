/* ===================================================================
   W5D Academy — Tree navigator + Reader + Progress
   Depends on: window.CURRICULUM, window.W5DDB
   =================================================================== */

(function () {
    'use strict';

    const $ = (sel, root) => (root || document).querySelector(sel);
    const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

    // ---------- State ----------
    let state = {
        currentSection: null,   // section id
        currentLesson: null,    // lesson id (anchor)
        progress: new Map(),    // 'sec#lesson' -> 'started' | 'completed'
        expanded: new Set()     // section ids expanded
    };

    // ---------- Boot ----------
    document.addEventListener('DOMContentLoaded', async () => {
        await W5DDB.open();
        state.progress = await W5DDB.getProgressMap();

        // Restore last position or expanded state
        const last = await W5DDB.getSetting('last-position');
        const savedExpanded = await W5DDB.getSetting('expanded-sections');
        if (savedExpanded && Array.isArray(savedExpanded)) {
            state.expanded = new Set(savedExpanded);
        } else {
            // Expand available + partial sections by default
            CURRICULUM.sections
                .filter((s) => s.status === 'available' || s.status === 'partial')
                .forEach((s) => state.expanded.add(s.id));
        }

        renderTree();
        wireSearch();
        wireGlobalActions();
        wireNotesPanel();
        wireBookmarksPanel();
        wireContinueBanner(last);
        wireResponsiveSidebar();

        // Route from query alias, hash, or last position (in that order)
        const route = parseRoute();
        if (route) {
            await loadLesson(route.sectionId, route.lessonId, 'replace');
        } else if (last && last.sectionId) {
            await loadLesson(last.sectionId, last.lessonId, false);
        } else {
            // Show welcome pane
            renderWelcome();
        }

        // Hash routing on back/forward — also handles query-alias changes via popstate
        window.addEventListener('hashchange', async () => {
            const h = parseRoute();
            if (h) await loadLesson(h.sectionId, h.lessonId, false);
        });
        window.addEventListener('popstate', async () => {
            const h = parseRoute();
            if (h) await loadLesson(h.sectionId, h.lessonId, false);
        });
    });

    // ---------- Route parsing (SEO-friendly query aliases + legacy hash) ----------
    // Supported forms, in order of precedence:
    //   1. ?course=<id-or-slug>&lesson=<id-or-slug>   (SEO alias, canonical for crawlers)
    //   2. #/<sectionId>/<lessonId>                    (legacy hash, still supported)
    // Both id and slug forms are accepted; ids win over slugs on conflict.
    function parseRoute() {
        // 1. Query alias
        const params = new URLSearchParams(window.location.search);
        const qCourse = params.get('course');
        const qLesson = params.get('lesson');
        if (qCourse) {
            const section = resolveSection(qCourse);
            if (section) {
                const lesson = qLesson ? resolveLesson(section, qLesson) : null;
                return { sectionId: section.id, lessonId: lesson ? lesson.id : null };
            }
        }
        // 2. Hash fallback
        const h = window.location.hash.replace(/^#\/?/, '');
        if (!h) return null;
        const [sectionId, lessonId] = h.split('/');
        if (!sectionId) return null;
        const section = resolveSection(sectionId);
        if (!section) return null;
        const lesson = lessonId ? resolveLesson(section, lessonId) : null;
        return { sectionId: section.id, lessonId: lesson ? lesson.id : (lessonId || null) };
    }

    // Legacy alias kept for any internal callers
    function parseHash() { return parseRoute(); }

    function resolveSection(key) {
        if (!key) return null;
        return CURRICULUM.sections.find((s) => s.id === key || s.slug === key) || null;
    }

    function resolveLesson(section, key) {
        if (!section || !key) return null;
        return section.lessons.find((l) => l.id === key || l.slug === key) || null;
    }

    // Build the canonical SEO-friendly URL for a section/lesson.
    // Uses slugs when available, falls back to ids.
    function buildRouteUrl(sectionId, lessonId) {
        const section = CURRICULUM.getSection(sectionId);
        if (!section) return '#';
        const sKey = section.slug || section.id;
        if (!lessonId) return `?course=${encodeURIComponent(sKey)}`;
        const lesson = section.lessons.find((l) => l.id === lessonId);
        const lKey = lesson ? (lesson.slug || lesson.id) : lessonId;
        return `?course=${encodeURIComponent(sKey)}&lesson=${encodeURIComponent(lKey)}`;
    }

    // Expose for other scripts / debugging
    window.W5DRoute = { parseRoute, buildRouteUrl, resolveSection, resolveLesson };

    // ---------- Tree ----------
    function renderTree() {
        const tree = $('#course-tree');
        tree.innerHTML = '';

        CURRICULUM.sections.forEach((section) => {
            const isOpen = state.expanded.has(section.id);
            const isAvail = section.status === 'available' || section.status === 'partial';
            const isPartial = section.status === 'partial';

            const li = document.createElement('li');
            li.className = 'tree-section';
            li.dataset.sectionId = section.id;

            // Compute completion
            const total = section.lessons.length;
            const done = section.lessons.filter((l) =>
                state.progress.get(`${section.id}#${l.id}`) === 'completed'
            ).length;
            const pct = total ? Math.round((done / total) * 100) : 0;

            const trackBadge = section.track === 'methods'
                ? 'bg-accent/10 text-cyan-700 dark:text-cyan-300'
                : section.track === 'portfolio'
                    ? 'bg-brand-500/10 text-brand-700 dark:text-brand-300'
                    : 'bg-slate-200 text-slate-700 dark:bg-white/10 dark:text-slate-300';

            li.innerHTML = `
                <button class="tree-section-header ${isAvail ? '' : 'is-roadmap'}" aria-expanded="${isOpen}">
                    <span class="tree-caret" aria-hidden="true">
                        <iconify-icon icon="lucide:chevron-right" width="14"></iconify-icon>
                    </span>
                    <span class="tree-section-code">${section.code}</span>
                    <span class="tree-section-title">${escapeHtml(section.title)}</span>
                    <span class="tree-section-meta">
                        <span class="tree-track ${trackBadge}">${section.track}</span>
                        ${total ? `<span class="tree-progress" title="${done}/${total} lessons completed">${pct}%</span>` : ''}
                        ${section.status === 'roadmap' ? '<span class="tree-roadmap-tag">soon</span>' : ''}
                        ${isPartial ? '<span class="tree-roadmap-tag tree-partial-tag">partial</span>' : ''}
                    </span>
                </button>
                <ul class="tree-lessons ${isOpen ? '' : 'is-collapsed'}" role="group"></ul>
            `;

            const ul = li.querySelector('.tree-lessons');
            if (isAvail && section.lessons.length) {
                section.lessons.forEach((lesson) => {
                    const key = `${section.id}#${lesson.id}`;
                    const status = state.progress.get(key);
                    const li2 = document.createElement('li');
                    li2.className = 'tree-lesson';
                    li2.dataset.lessonId = lesson.id;
                    li2.dataset.sectionId = section.id;
                    li2.innerHTML = `
                        <a href="${buildRouteUrl(section.id, lesson.id)}" class="tree-lesson-link">
                            <span class="tree-lesson-status" data-status="${status || 'none'}" aria-hidden="true"></span>
                            <span class="tree-lesson-title">${escapeHtml(lesson.title)}</span>
                        </a>
                    `;
                    ul.appendChild(li2);
                });
            } else if (section.status === 'roadmap') {
                ul.innerHTML = `<li class="tree-lesson tree-lesson-roadmap"><span class="tree-lesson-title">${escapeHtml(section.summary)}</span></li>`;
            }

            // Header click toggles collapse
            li.querySelector('.tree-section-header').addEventListener('click', (e) => {
                e.preventDefault();
                toggleSection(section.id);
            });

            tree.appendChild(li);
        });

        // Mark active
        highlightActive();
    }

    function toggleSection(id) {
        if (state.expanded.has(id)) state.expanded.delete(id);
        else state.expanded.add(id);
        W5DDB.setSetting('expanded-sections', Array.from(state.expanded));
        renderTree();
    }

    function highlightActive() {
        $$('.tree-lesson.is-active').forEach((el) => el.classList.remove('is-active'));
        $$('.tree-section.is-active').forEach((el) => el.classList.remove('is-active'));
        if (!state.currentSection) return;
        const sectionEl = $(`.tree-section[data-section-id="${state.currentSection}"]`);
        if (sectionEl) sectionEl.classList.add('is-active');
        if (state.currentLesson) {
            const lessonEl = $(`.tree-lesson[data-section-id="${state.currentSection}"][data-lesson-id="${state.currentLesson}"]`);
            if (lessonEl) lessonEl.classList.add('is-active');
        }
    }

    // ---------- Reader ----------
    async function loadLesson(sectionId, lessonId, pushHash) {
        const section = CURRICULUM.getSection(sectionId);
        if (!section) {
            renderWelcome();
            return;
        }

        // Show loader
        const reader = $('#reader');
        reader.innerHTML = renderReaderSkeleton();

        // Fetch content once per section, cache on the section object
        let html = section._cachedHtml;
        if (!html) {
            if ((section.status !== 'available' && section.status !== 'partial') || !section.file) {
                reader.innerHTML = renderRoadmap(section);
                state.currentSection = section.id;
                state.currentLesson = null;
                highlightActive();
                updateReaderChrome(section, null);
                return;
            }
            try {
                const res = await fetch(section.file);
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                html = await res.text();
                section._cachedHtml = html;
            } catch (err) {
                reader.innerHTML = `<div class="reader-error"><h2>Could not load course content</h2><p>${escapeHtml(err.message)}</p><p>Make sure this page is served through a local web server (not opened with <code>file://</code>) — IndexedDB and <code>fetch()</code> require an HTTP origin.</p></div>`;
                return;
            }
        }

        // Extract just the article body if the file is a full HTML document
        const article = extractArticle(html);

        // Render into reader — with animated hero and responsive ad slots wrapping the article
        reader.innerHTML = `
            <div class="reader-chrome" id="reader-chrome"></div>
            ${renderCourseHero(section)}
            ${renderAdSlot('top', section)}
            <article id="lesson-article" class="prose-w5d">${article}</article>
            ${renderAdSlot('bottom', section)}
            <nav class="reader-pager" id="reader-pager"></nav>
        `;

        state.currentSection = section.id;

        // Scroll to lesson anchor if given
        if (lessonId) {
            state.currentLesson = lessonId;
            const lessonMeta = section.lessons.find((l) => l.id === lessonId);
            if (lessonMeta && lessonMeta.anchor) {
                setTimeout(() => {
                    const target = document.getElementById(lessonMeta.anchor);
                    if (target) {
                        // Smooth scroll with header offset
                        const y = target.getBoundingClientRect().top + window.pageYOffset - 80;
                        window.scrollTo({ top: y, behavior: 'smooth' });
                    }
                }, 50);
            }
        } else {
            state.currentLesson = section.lessons[0] ? section.lessons[0].id : null;
            window.scrollTo({ top: 0 });
        }

        if (pushHash !== false) {
            // Upgrade the URL to the SEO-friendly query alias form, using slugs when present.
            const newUrl = buildRouteUrl(section.id, state.currentLesson);
            const current = window.location.search + window.location.hash;
            const target = newUrl + (window.location.hash && !newUrl.includes('#') ? '' : '');
            if (current !== newUrl) {
                try {
                    history.replaceState(null, '', newUrl);
                } catch (e) {
                    // Fallback: hash form if history API somehow fails
                    window.location.hash = `#/${section.id}${state.currentLesson ? '/' + state.currentLesson : ''}`;
                }
            }
        }

        updateReaderChrome(section, state.currentLesson);
        buildPager(section, state.currentLesson);
        highlightActive();

        // Save last position + mark lesson started
        W5DDB.setSetting('last-position', {
            sectionId: section.id,
            lessonId: state.currentLesson,
            title: section.title,
            savedAt: Date.now()
        });
        if (state.currentLesson) {
            const key = `${section.id}#${state.currentLesson}`;
            if (state.progress.get(key) !== 'completed') {
                state.progress.set(key, 'started');
                W5DDB.setProgress(section.id, state.currentLesson, 'started');
            }
        }

        // Setup in-article scroll spy for lesson anchors
        setupScrollSpy(section);

        // Reading progress bar
        wireReadingProgress();

        // Close mobile sidebar
        document.body.classList.remove('sidebar-open');
    }

    function extractArticle(html) {
        // If the file has an <article> or <main>, use that; else use the whole html
        const m = html.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
        if (m) return m[1];
        const b = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
        return b ? b[1] : html;
    }

    // ---------- Animated hero (rendered above every course page) ----------
    function renderCourseHero(section) {
        if (!section) return '';
        const trackLabel = section.track === 'methods' ? 'Methods track'
            : section.track === 'portfolio' ? 'Portfolio track'
            : 'Foundation';
        return `
            <header class="course-hero course-hero-animated" data-track="${section.track}">
                <div class="course-hero-orbs" aria-hidden="true">
                    <span class="orb orb-1"></span>
                    <span class="orb orb-2"></span>
                    <span class="orb orb-3"></span>
                </div>
                <div class="course-hero-grid" aria-hidden="true"></div>
                <div class="course-hero-inner">
                    <p class="course-hero-eyebrow">
                        <span class="course-hero-code">${escapeHtml(section.code)}</span>
                        <span class="course-hero-dot">·</span>
                        <span class="course-hero-track">${trackLabel}</span>
                        <span class="course-hero-dot">·</span>
                        <span class="course-hero-hours">${section.hours}h</span>
                        <span class="course-hero-dot">·</span>
                        <span class="course-hero-verified">verified ${escapeHtml(CURRICULUM.verified)}</span>
                    </p>
                    <h1 class="course-hero-title">${escapeHtml(section.title)}</h1>
                    <p class="course-hero-sub">${escapeHtml(section.summary)}</p>
                </div>
            </header>
        `;
    }

    // ---------- Responsive Ad Slot (AdSense-ready placeholder) ----------
    // NOTE: no publisher IDs are hardcoded. When you have a real ca-pub-* client
    // and slot ID, set them on window.W5D_ADS = { client, slotTop, slotBottom }
    // BEFORE academy.js loads, and this function will emit real <ins> tags. Until
    // then it emits a visible, honest placeholder that reserves layout space so
    // Core Web Vitals CLS is unaffected once ads are enabled.
    function renderAdSlot(position, section) {
        const ads = window.W5D_ADS || {};
        const client = ads.client || '';
        const slot = position === 'top' ? (ads.slotTop || '') : (ads.slotBottom || '');
        if (client && slot) {
            // Real AdSense unit. The AdSense loader script must be included once
            // in courses.html <head> when W5D_ADS is configured. We push() after
            // the <ins> is in the DOM.
            setTimeout(() => {
                try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (_) {}
            }, 0);
            return `
                <aside class="ad-slot ad-slot-${position}" aria-label="Advertisement">
                    <ins class="adsbygoogle"
                         style="display:block"
                         data-ad-client="${escapeHtml(client)}"
                         data-ad-slot="${escapeHtml(slot)}"
                         data-ad-format="auto"
                         data-full-width-responsive="true"></ins>
                </aside>`;
        }
        // Placeholder — reserved layout, honest label
        const label = position === 'top' ? 'Sponsored placement' : 'Sponsored placement';
        return `
            <aside class="ad-slot ad-slot-${position} ad-slot-placeholder" aria-label="Advertisement placement">
                <div class="ad-slot-inner">
                    <span class="ad-slot-label">
                        <iconify-icon icon="lucide:megaphone" width="14"></iconify-icon>
                        ${label}
                    </span>
                    <span class="ad-slot-note">Responsive ad unit · configure <code>window.W5D_ADS</code> to activate</span>
                </div>
            </aside>`;
    }

    async function updateReaderChrome(section, lessonId) {
        const chrome = $('#reader-chrome');
        if (!chrome) return;
        const lessonMeta = lessonId ? section.lessons.find((l) => l.id === lessonId) : null;
        const bookmarked = lessonId ? await W5DDB.isBookmarked(section.id, lessonId) : false;
        const status = lessonId ? state.progress.get(`${section.id}#${lessonId}`) : null;

        chrome.innerHTML = `
            <div class="reader-crumbs">
                <span class="reader-crumb-code">${section.code}</span>
                <span class="reader-crumb-sep">·</span>
                <span class="reader-crumb-title">${escapeHtml(section.title)}</span>
                ${lessonMeta ? `<span class="reader-crumb-sep">›</span><span class="reader-crumb-lesson">${escapeHtml(lessonMeta.title)}</span>` : ''}
            </div>
            <div class="reader-actions">
                <button class="reader-action" id="btn-complete" data-status="${status || ''}" title="Mark this lesson complete">
                    <iconify-icon icon="${status === 'completed' ? 'lucide:check-circle-2' : 'lucide:circle'}"></iconify-icon>
                    <span>${status === 'completed' ? 'Completed' : 'Mark complete'}</span>
                </button>
                <button class="reader-action" id="btn-bookmark" data-active="${bookmarked}" title="Bookmark this lesson">
                    <iconify-icon icon="${bookmarked ? 'lucide:bookmark-check' : 'lucide:bookmark'}"></iconify-icon>
                    <span>${bookmarked ? 'Saved' : 'Save'}</span>
                </button>
                <button class="reader-action" id="btn-notes" title="Open notes for this lesson">
                    <iconify-icon icon="lucide:pen-line"></iconify-icon>
                    <span>Notes</span>
                </button>
            </div>
        `;

        $('#btn-complete').addEventListener('click', async () => {
            if (!lessonId) return;
            const key = `${section.id}#${lessonId}`;
            const cur = state.progress.get(key);
            const next = cur === 'completed' ? 'started' : 'completed';
            state.progress.set(key, next);
            await W5DDB.setProgress(section.id, lessonId, next);
            renderTree();
            updateReaderChrome(section, lessonId);
        });

        $('#btn-bookmark').addEventListener('click', async () => {
            if (!lessonId) return;
            await W5DDB.toggleBookmark(section.id, lessonId, {
                title: lessonMeta ? lessonMeta.title : '',
                sectionTitle: section.title
            });
            updateReaderChrome(section, lessonId);
        });

        $('#btn-notes').addEventListener('click', () => openNotesPanel());
    }

    function buildPager(section, lessonId) {
        const pager = $('#reader-pager');
        if (!pager) return;
        const idx = section.lessons.findIndex((l) => l.id === lessonId);
        const prev = idx > 0 ? section.lessons[idx - 1] : null;
        const next = idx >= 0 && idx < section.lessons.length - 1 ? section.lessons[idx + 1] : null;

        // Cross-section navigation
        const secIdx = CURRICULUM.sections.findIndex((s) => s.id === section.id);
        const prevSection = !prev && secIdx > 0
            ? findPrevAvailableSection(secIdx) : null;
        const nextSection = !next && secIdx < CURRICULUM.sections.length - 1
            ? findNextAvailableSection(secIdx) : null;

        pager.innerHTML = `
            <div class="pager-prev">
                ${prev
                    ? `<a href="${buildRouteUrl(section.id, prev.id)}"><iconify-icon icon="lucide:arrow-left"></iconify-icon><span><small>Previous</small>${escapeHtml(prev.title)}</span></a>`
                    : prevSection
                        ? `<a href="${buildRouteUrl(prevSection.id, null)}"><iconify-icon icon="lucide:arrow-left"></iconify-icon><span><small>Previous section</small>${escapeHtml(prevSection.title)}</span></a>`
                        : ''}
            </div>
            <div class="pager-next">
                ${next
                    ? `<a href="${buildRouteUrl(section.id, next.id)}"><span><small>Next</small>${escapeHtml(next.title)}</span><iconify-icon icon="lucide:arrow-right"></iconify-icon></a>`
                    : nextSection
                        ? `<a href="${buildRouteUrl(nextSection.id, null)}"><span><small>Next section</small>${escapeHtml(nextSection.title)}</span><iconify-icon icon="lucide:arrow-right"></iconify-icon></a>`
                        : ''}
            </div>
        `;
    }

    function findPrevAvailableSection(fromIdx) {
        for (let i = fromIdx - 1; i >= 0; i--) {
            const s = CURRICULUM.sections[i];
            if (s.status === 'available' || s.status === 'partial') return s;
        }
        return null;
    }
    function findNextAvailableSection(fromIdx) {
        for (let i = fromIdx + 1; i < CURRICULUM.sections.length; i++) {
            const s = CURRICULUM.sections[i];
            if (s.status === 'available' || s.status === 'partial') return s;
        }
        return null;
    }

    function setupScrollSpy(section) {
        const anchors = section.lessons
            .map((l) => ({ id: l.id, anchor: l.anchor, el: document.getElementById(l.anchor) }))
            .filter((x) => x.el);
        if (!anchors.length) return;

        if (window._w5dSpy) window._w5dSpy.disconnect();
        const io = new IntersectionObserver((entries) => {
            entries.forEach((e) => {
                if (e.isIntersecting) {
                    const match = anchors.find((a) => a.el === e.target);
                    if (match && match.id !== state.currentLesson) {
                        state.currentLesson = match.id;
                        try {
                            history.replaceState(null, '', buildRouteUrl(section.id, match.id));
                        } catch (_) { /* ignore */ }
                        highlightActive();
                        updateReaderChrome(section, match.id);
                        buildPager(section, match.id);
                    }
                }
            });
        }, { rootMargin: '-40% 0px -55% 0px', threshold: 0 });
        anchors.forEach((a) => io.observe(a.el));
        window._w5dSpy = io;
    }

    function wireReadingProgress() {
        const bar = $('#reading-progress');
        if (!bar) return;
        const onScroll = () => {
            const article = $('#lesson-article');
            if (!article) { bar.style.width = '0%'; return; }
            const rect = article.getBoundingClientRect();
            const viewport = window.innerHeight;
            const total = article.offsetHeight - viewport;
            const scrolled = Math.min(Math.max(-rect.top, 0), Math.max(total, 1));
            bar.style.width = `${(scrolled / Math.max(total, 1)) * 100}%`;
        };
        window.removeEventListener('scroll', window._w5dPB);
        window._w5dPB = onScroll;
        window.addEventListener('scroll', onScroll, { passive: true });
        onScroll();
    }

    // ---------- Welcome / Roadmap panes ----------
    function renderWelcome() {
        const totalLessons = CURRICULUM.sections.reduce((n, s) => n + s.lessons.length, 0);
        const completed = Array.from(state.progress.values()).filter((v) => v === 'completed').length;

        const reader = $('#reader');
        reader.innerHTML = `
            <div class="reader-welcome">
                <span class="welcome-tag">${escapeHtml(CURRICULUM.department)} · verified ${CURRICULUM.verified}</span>
                <h1>${escapeHtml(CURRICULUM.title)}</h1>
                <p class="welcome-sub">${escapeHtml(CURRICULUM.subtitle)}</p>

                <div class="welcome-stats">
                    <div><span class="stat-num">${CURRICULUM.sections.filter((s) => s.status === 'available').length}</span><span class="stat-lbl">sections available</span></div>
                    <div><span class="stat-num">${totalLessons}</span><span class="stat-lbl">lessons written</span></div>
                    <div><span class="stat-num">${completed}</span><span class="stat-lbl">completed by you</span></div>
                </div>

                <div class="welcome-actions">
                    <a href="?course=front-matter" class="w5d-btn w5d-btn-primary"><iconify-icon icon="lucide:play"></iconify-icon> Start with the Front Matter</a>
                    <a href="?course=course-0" class="w5d-btn w5d-btn-ghost">Jump to Course 0 · Decision Economics</a>
                </div>

                <div class="welcome-map">
                    <h2>Curriculum map</h2>
                    <p class="muted">A rigid six-lesson spine per course. Two tracks: <em>methods</em> (transferable) and <em>portfolio</em> (one specific bet, labeled as such).</p>
                    <div class="welcome-grid" id="welcome-grid"></div>
                </div>
            </div>
        `;

        const grid = $('#welcome-grid');
        CURRICULUM.sections.forEach((s) => {
            const total = s.lessons.length;
            const done = s.lessons.filter((l) => state.progress.get(`${s.id}#${l.id}`) === 'completed').length;
            const pct = total ? Math.round((done / total) * 100) : 0;
            const card = document.createElement('a');
            card.className = `welcome-card ${s.status}`;
            card.href = buildRouteUrl(s.id, null);
            card.innerHTML = `
                <header>
                    <span class="welcome-code">${s.code}</span>
                    <span class="welcome-track track-${s.track}">${s.track}</span>
                </header>
                <h3>${escapeHtml(s.title)}</h3>
                <p>${escapeHtml(s.summary)}</p>
                <footer>
                    <span>${s.hours}h${s.lessons.length ? ' · ' + s.lessons.length + ' lessons' : ''}</span>
                    ${s.status === 'available' && total
                        ? `<span class="welcome-progress"><span style="width:${pct}%"></span></span>`
                        : `<span class="welcome-soon">Roadmap</span>`}
                </footer>
            `;
            grid.appendChild(card);
        });
    }

    function renderRoadmap(section) {
        return `
            <div class="reader-roadmap">
                <span class="welcome-tag">${section.code} · Coming next</span>
                <h1>${escapeHtml(section.title)}</h1>
                <p class="welcome-sub">${escapeHtml(section.summary)}</p>
                <p><strong>Estimated:</strong> ${section.hours}h · <strong>Track:</strong> ${section.track} · <strong>Prerequisite:</strong> ${section.prerequisite || 'none'}</p>
                <p class="muted">This section will be produced in the next content pass. Its shape is fixed by the front-matter's six-lesson spine: <em>what is it · why it matters · how to do it · lab · common mistakes · scenario assessment</em>.</p>
                <div class="welcome-actions">
                    <a href="?course=front-matter" class="w5d-btn w5d-btn-ghost">Read the front matter</a>
                    <a href="?course=course-0" class="w5d-btn w5d-btn-primary">Start Course 0</a>
                </div>
            </div>
        `;
    }

    function renderReaderSkeleton() {
        return `
            <div class="reader-chrome" id="reader-chrome"></div>
            <div class="reader-loading">
                <div class="skeleton skeleton-title"></div>
                <div class="skeleton skeleton-line"></div>
                <div class="skeleton skeleton-line"></div>
                <div class="skeleton skeleton-line short"></div>
                <div class="skeleton skeleton-line"></div>
            </div>
        `;
    }

    // ---------- Search ----------
    function wireSearch() {
        const input = $('#tree-search');
        if (!input) return;
        input.addEventListener('input', () => {
            const q = input.value.trim().toLowerCase();
            $$('.tree-section').forEach((sec) => {
                const secTitle = sec.querySelector('.tree-section-title').textContent.toLowerCase();
                const lessons = sec.querySelectorAll('.tree-lesson');
                let anyLesson = false;
                lessons.forEach((l) => {
                    const t = l.textContent.toLowerCase();
                    const match = !q || t.includes(q);
                    l.classList.toggle('is-hidden', !match);
                    if (match) anyLesson = true;
                });
                const secMatch = !q || secTitle.includes(q) || anyLesson;
                sec.classList.toggle('is-hidden', !secMatch);
                if (q) sec.querySelector('.tree-lessons').classList.remove('is-collapsed');
            });
        });
    }

    // ---------- Global actions (theme, export, wipe) ----------
    function wireGlobalActions() {
        // Theme toggle (reuse from main.js pattern, storage key shared)
        const themeBtn = $('#theme-toggle');
        if (themeBtn) {
            const applyTheme = (t) => {
                document.documentElement.classList.toggle('dark', t === 'dark');
                const icon = themeBtn.querySelector('iconify-icon');
                if (icon) icon.setAttribute('icon', t === 'dark' ? 'bi:moon-stars' : 'bi:sun');
            };
            const stored = localStorage.getItem('w5d-theme') || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
            applyTheme(stored);
            themeBtn.addEventListener('click', () => {
                const next = document.documentElement.classList.contains('dark') ? 'light' : 'dark';
                localStorage.setItem('w5d-theme', next);
                applyTheme(next);
            });
        }

        // Export
        $('#btn-export')?.addEventListener('click', async () => {
            const data = await W5DDB.exportAll();
            const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `w5d-academy-backup-${new Date().toISOString().slice(0, 10)}.json`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
        });

        // Import
        $('#btn-import')?.addEventListener('click', () => $('#file-import').click());
        $('#file-import')?.addEventListener('change', async (e) => {
            const file = e.target.files[0];
            if (!file) return;
            try {
                const text = await file.text();
                const data = JSON.parse(text);
                await W5DDB.importAll(data);
                state.progress = await W5DDB.getProgressMap();
                renderTree();
                alert('Import complete.');
            } catch (err) {
                alert('Import failed: ' + err.message);
            }
            e.target.value = '';
        });

        // Wipe
        $('#btn-wipe')?.addEventListener('click', async () => {
            if (!confirm('Erase all your progress, bookmarks and notes on this device?')) return;
            await W5DDB.wipe();
            state.progress = new Map();
            renderTree();
            renderWelcome();
        });

        // Mobile toggle
        $('#sidebar-toggle')?.addEventListener('click', () => {
            document.body.classList.toggle('sidebar-open');
        });
        $('#sidebar-backdrop')?.addEventListener('click', () => {
            document.body.classList.remove('sidebar-open');
        });
    }

    // ---------- Notes panel ----------
    let notesDebounce = null;
    function wireNotesPanel() {
        const panel = $('#notes-panel');
        $('#notes-close')?.addEventListener('click', closeNotesPanel);
        $('#notes-backdrop')?.addEventListener('click', closeNotesPanel);

        const ta = $('#notes-textarea');
        ta?.addEventListener('input', () => {
            if (!state.currentSection || !state.currentLesson) return;
            clearTimeout(notesDebounce);
            const val = ta.value;
            $('#notes-status').textContent = 'Saving…';
            notesDebounce = setTimeout(async () => {
                await W5DDB.setNote(state.currentSection, state.currentLesson, val);
                $('#notes-status').textContent = 'Saved locally';
            }, 400);
        });
    }

    async function openNotesPanel() {
        if (!state.currentSection || !state.currentLesson) return;
        const panel = $('#notes-panel');
        const ta = $('#notes-textarea');
        const section = CURRICULUM.getSection(state.currentSection);
        const lesson = section.lessons.find((l) => l.id === state.currentLesson);
        $('#notes-title').textContent = lesson ? lesson.title : section.title;
        ta.value = await W5DDB.getNote(state.currentSection, state.currentLesson);
        $('#notes-status').textContent = ta.value ? 'Loaded from device' : 'No notes yet';
        panel.classList.add('is-open');
        setTimeout(() => ta.focus(), 100);
    }

    function closeNotesPanel() {
        $('#notes-panel')?.classList.remove('is-open');
    }

    // ---------- Bookmarks panel ----------
    function wireBookmarksPanel() {
        const btn = $('#btn-bookmarks');
        const panel = $('#bookmarks-panel');
        btn?.addEventListener('click', async () => {
            const list = $('#bookmarks-list');
            const notesList = $('#notes-list');
            const [bookmarks, notes] = await Promise.all([
                W5DDB.getAllBookmarks(), W5DDB.getAllNotes()
            ]);
            list.innerHTML = bookmarks.length
                ? bookmarks.map((b) => `
                    <li>
                        <a href="${buildRouteUrl(b.sectionId, b.lessonId)}" data-close-panel>
                            <span class="bm-title">${escapeHtml(b.title || b.lessonId)}</span>
                            <span class="bm-section">${escapeHtml(b.sectionTitle || '')}</span>
                        </a>
                    </li>`).join('')
                : '<li class="empty">No bookmarks yet. Use the “Save” button in any lesson.</li>';

            notesList.innerHTML = notes.length
                ? notes.map((n) => `
                    <li>
                        <a href="${buildRouteUrl(n.sectionId, n.lessonId)}" data-close-panel>
                            <span class="bm-title">${escapeHtml(n.body.slice(0, 60))}${n.body.length > 60 ? '…' : ''}</span>
                            <span class="bm-section">${new Date(n.updatedAt).toLocaleString()}</span>
                        </a>
                    </li>`).join('')
                : '<li class="empty">No notes yet. Open a lesson and click “Notes”.</li>';

            panel.classList.add('is-open');
        });
        $('#bookmarks-close')?.addEventListener('click', () => panel.classList.remove('is-open'));
        $('#bookmarks-backdrop')?.addEventListener('click', () => panel.classList.remove('is-open'));
        panel?.addEventListener('click', (e) => {
            if (e.target.closest('[data-close-panel]')) panel.classList.remove('is-open');
        });
    }

    // ---------- Continue banner ----------
    function wireContinueBanner(last) {
        const banner = $('#continue-banner');
        if (!banner || !last || !last.sectionId) return;
        const section = CURRICULUM.getSection(last.sectionId);
        if (!section) return;
        const lessonMeta = last.lessonId ? section.lessons.find((l) => l.id === last.lessonId) : null;
        banner.innerHTML = `
            <span>Continue where you left off · <strong>${escapeHtml(section.title)}</strong>${lessonMeta ? ' — ' + escapeHtml(lessonMeta.title) : ''}</span>
            <a href="${buildRouteUrl(last.sectionId, last.lessonId)}" class="w5d-btn w5d-btn-sm w5d-btn-primary">Resume</a>
            <button class="w5d-btn w5d-btn-sm w5d-btn-ghost" id="dismiss-continue" aria-label="Dismiss">✕</button>
        `;
        banner.classList.add('is-visible');
        $('#dismiss-continue').addEventListener('click', () => banner.classList.remove('is-visible'));
    }

    // ---------- Responsive sidebar ----------
    function wireResponsiveSidebar() {
        // ESC closes panels
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                document.body.classList.remove('sidebar-open');
                $('#notes-panel')?.classList.remove('is-open');
                $('#bookmarks-panel')?.classList.remove('is-open');
            }
        });
    }

    // ---------- Utils ----------
    function escapeHtml(str) {
        return String(str || '').replace(/[&<>"']/g, (c) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[c]));
    }
})();
