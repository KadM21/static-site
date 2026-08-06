/* ===================================================================
   W5D Academy — HumanIT / 2030B
   Landing-page JavaScript
   - Header scroll state
   - Mega menu (click-to-open, click-away, ESC, keyboard-safe)
   - Mobile menu + mobile accordions
   - Theme toggle (shared with academy.js via localStorage['w5d-theme'])
   - How-it-works tabs
   - Reveal-on-scroll
   - Back to top
   =================================================================== */

(function () {
    'use strict';

    // ---------- Year ----------
    const yearEl = document.getElementById('year');
    if (yearEl) yearEl.textContent = new Date().getFullYear();

    // ---------- Header scroll state ----------
    const header = document.getElementById('site-header');
    const backTop = document.getElementById('back-to-top');
    const onScroll = () => {
        if (!header) return;
        if (window.scrollY > 12) header.classList.add('is-scrolled');
        else header.classList.remove('is-scrolled');

        if (backTop) {
            if (window.scrollY > 400) backTop.classList.add('is-visible');
            else backTop.classList.remove('is-visible');
        }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();

    // ---------- MEGA MENU ----------
    // Only one panel visible at a time. Click to open, click again or
    // outside to close. ESC closes. Focus & aria states are kept sane.
    const megaRoot     = document.getElementById('mega-root');
    const megaBackdrop = document.getElementById('mega-backdrop');
    const triggers     = Array.from(document.querySelectorAll('.nav-link-trigger'));

    const closeMega = () => {
        if (!megaRoot) return;
        megaRoot.classList.remove('is-open');
        megaRoot.setAttribute('aria-hidden', 'true');
        megaRoot.querySelectorAll('.mega-panel').forEach((p) => p.classList.remove('is-open'));
        triggers.forEach((t) => t.setAttribute('aria-expanded', 'false'));
        if (megaBackdrop) megaBackdrop.classList.remove('is-open');
    };

    const openMega = (name) => {
        if (!megaRoot) return;
        const target = megaRoot.querySelector('.mega-panel[data-mega-panel="' + name + '"]');
        if (!target) return;

        megaRoot.classList.add('is-open');
        megaRoot.setAttribute('aria-hidden', 'false');

        megaRoot.querySelectorAll('.mega-panel').forEach((p) => {
            p.classList.toggle('is-open', p === target);
        });
        triggers.forEach((t) => {
            const isThis = t.dataset.mega === name;
            t.setAttribute('aria-expanded', isThis ? 'true' : 'false');
        });
        if (megaBackdrop) megaBackdrop.classList.add('is-open');
    };

    triggers.forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const isOpen = btn.getAttribute('aria-expanded') === 'true';
            if (isOpen) closeMega();
            else openMega(btn.dataset.mega);
        });
    });

    // Click-away: any click outside the header nav closes the mega
    document.addEventListener('click', (e) => {
        if (!megaRoot || !megaRoot.classList.contains('is-open')) return;
        const insideNav = e.target.closest('#site-header');
        if (!insideNav) closeMega();
    });

    // Any link inside a mega panel closes on click
    if (megaRoot) {
        megaRoot.addEventListener('click', (e) => {
            const a = e.target.closest('a');
            if (a) closeMega();
        });
    }

    // ESC closes
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeMega();
    });

    // Any resize / anchor jump: close to avoid stuck panels
    window.addEventListener('resize', closeMega);
    window.addEventListener('hashchange', closeMega);

    // ---------- Mobile menu ----------
    const mobileBtn  = document.getElementById('mobile-toggle');
    const mobileMenu = document.getElementById('mobile-menu');
    if (mobileBtn && mobileMenu) {
        mobileBtn.addEventListener('click', () => {
            const willOpen = mobileMenu.classList.contains('hidden');
            mobileMenu.classList.toggle('hidden');
            mobileBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        });
        // Close mobile menu when a real link is clicked (not accordion toggles)
        mobileMenu.querySelectorAll('a').forEach((a) =>
            a.addEventListener('click', () => {
                mobileMenu.classList.add('hidden');
                mobileBtn.setAttribute('aria-expanded', 'false');
            })
        );
    }

    // Mobile accordions inside the mobile menu
    document.querySelectorAll('.mobile-accordion').forEach((btn) => {
        btn.setAttribute('aria-expanded', 'false');
        btn.addEventListener('click', () => {
            const id = btn.dataset.accordion;
            const body = document.getElementById(id);
            if (!body) return;
            const isOpen = !body.classList.contains('hidden');
            body.classList.toggle('hidden');
            btn.setAttribute('aria-expanded', isOpen ? 'false' : 'true');
        });
    });

    // ---------- Theme toggle (light / dark) — shared with academy.js ----------
    const root = document.documentElement;
    const themeBtn  = document.getElementById('theme-toggle');
    const themeIcon = document.getElementById('theme-icon');

    const applyTheme = (theme) => {
        if (theme === 'dark') {
            root.classList.add('dark');
            if (themeIcon) themeIcon.setAttribute('icon', 'bi:moon-stars');
        } else {
            root.classList.remove('dark');
            if (themeIcon) themeIcon.setAttribute('icon', 'bi:sun');
        }
    };

    const stored = localStorage.getItem('w5d-theme');
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    applyTheme(stored || (prefersDark ? 'dark' : 'light'));

    if (themeBtn) {
        themeBtn.addEventListener('click', () => {
            const next = root.classList.contains('dark') ? 'light' : 'dark';
            localStorage.setItem('w5d-theme', next);
            applyTheme(next);
        });
    }

    // ---------- Tabs (how-it-works section) ----------
    const tabButtons = document.querySelectorAll('.tab-btn');
    const tabPanels  = document.querySelectorAll('.tab-panel');
    const activateTab = (id) => {
        tabButtons.forEach((b) => b.classList.toggle('is-active', b.dataset.tab === id));
        tabPanels.forEach((p) => {
            const on = p.dataset.panel === id;
            p.classList.toggle('is-active', on);
            // Tailwind's `hidden` and our `.is-active` both must agree
            if (on) p.classList.remove('hidden');
            else p.classList.add('hidden');
        });
    };
    tabButtons.forEach((btn) => btn.addEventListener('click', () => activateTab(btn.dataset.tab)));
    if (tabButtons.length) activateTab(tabButtons[0].dataset.tab);

    // ---------- Reveal-on-scroll ----------
    const revealCandidates = document.querySelectorAll(
        'section h2, section h3, section p, section .rounded-2xl, section .rounded-3xl, section .curriculum-card'
    );
    revealCandidates.forEach((el) => el.classList.add('reveal'));

    if ('IntersectionObserver' in window) {
        const io = new IntersectionObserver(
            (entries) => {
                entries.forEach((entry) => {
                    if (entry.isIntersecting) {
                        entry.target.classList.add('is-visible');
                        io.unobserve(entry.target);
                    }
                });
            },
            { threshold: 0.1, rootMargin: '0px 0px -40px 0px' }
        );
        revealCandidates.forEach((el) => io.observe(el));
    } else {
        revealCandidates.forEach((el) => el.classList.add('is-visible'));
    }

    // ---------- Back to top ----------
    if (backTop) {
        backTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
    }
})();
