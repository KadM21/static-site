/* ===================================================================
   Meta-Ω Library — QCM wizard  (window.OmegaQuiz)
   -------------------------------------------------------------------
   Loads a quiz definition from JSON, walks the reader through it one
   question at a time, scores it, saves the attempt, and — on a pass —
   grants the unlock through OmegaAccess.

   Quiz JSON shape (see data/quizzes/*.json):
     {
       id, bookId, demo, passScore, shuffle, questionsPerAttempt,
       title:  { ar, en, fr },
       intro:  { ar, en, fr },
       questions: [{
         id,
         prompt:  { ar, en, fr },
         options: [ { ar, en, fr }, … ],
         answer: <index of the correct option>,
         explanation: { ar, en, fr }
       }]
     }

   Localized strings inside the quiz fall back: current lang → en → ar.
   =================================================================== */

(function () {
    'use strict';

    const t = (k, v) => (window.I18N ? window.I18N.t(k, v) : k);
    const lang = () => (window.I18N ? window.I18N.lang : 'en');

    const cache = new Map();
    let modal = null;
    let state = null;

    /* ------------------------------ helpers ------------------------------ */

    function localized(value) {
        if (value == null) return '';
        if (typeof value === 'string') return value;
        return value[lang()] || value.en || value.ar || value.fr || '';
    }

    function esc(s) {
        return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    }

    /** Arabic content must render RTL regardless of the UI language. */
    function dirAttrFor(value) {
        const text = localized(value);
        const isArabic = /[\u0600-\u06FF]/.test(text);
        return isArabic ? ' dir="rtl" lang="ar"' : ' dir="ltr"';
    }

    function shuffled(arr) {
        const a = arr.slice();
        for (let i = a.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [a[i], a[j]] = [a[j], a[i]];
        }
        return a;
    }

    async function load(url) {
        if (cache.has(url)) return cache.get(url);
        const res = await fetch(url, { cache: 'no-cache' });
        if (!res.ok) throw new Error(`Quiz not found: ${url} (${res.status})`);
        const json = await res.json();
        cache.set(url, json);
        return json;
    }

    /** Resolve the quiz URL for a book from its access rule. */
    function quizUrlFor(book) {
        const rule = window.OmegaAccess ? window.OmegaAccess.ruleFor(book) : {};
        return rule.quiz || `data/quizzes/${book.id}.json`;
    }

    /* ------------------------------- modal ------------------------------- */

    function ensureModal() {
        if (modal) return modal;
        modal = document.createElement('div');
        modal.className = 'omega-modal';
        modal.id = 'quiz-modal';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.innerHTML = `
            <div class="omega-modal-backdrop" data-quiz-close></div>
            <div class="omega-modal-panel quiz-panel" role="document">
                <header class="omega-modal-head">
                    <div>
                        <p class="omega-modal-eyebrow" id="quiz-eyebrow"></p>
                        <h2 class="omega-modal-title" id="quiz-heading"></h2>
                    </div>
                    <button class="icon-btn" data-quiz-close aria-label="${esc(t('quiz.close'))}">
                        <iconify-icon icon="lucide:x" width="18"></iconify-icon>
                    </button>
                </header>
                <div class="quiz-progress-track"><div class="quiz-progress-bar" id="quiz-progress"></div></div>
                <div class="omega-modal-body" id="quiz-body"></div>
                <footer class="omega-modal-foot" id="quiz-foot"></footer>
            </div>`;
        document.body.appendChild(modal);

        modal.addEventListener('click', (e) => {
            if (e.target.closest('[data-quiz-close]')) close();
        });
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
        if (state && state.onClose) state.onClose(state.lastResult || null);
    }

    /* ------------------------------ rendering ---------------------------- */

    function renderHead() {
        const q = state.quiz;
        modal.querySelector('#quiz-eyebrow').textContent = t('quiz.title');
        modal.querySelector('#quiz-heading').textContent =
            localized(q.title) || t('gate.quizTitle');
    }

    function setProgress(pct) {
        modal.querySelector('#quiz-progress').style.width = `${Math.max(0, Math.min(100, pct))}%`;
    }

    function renderQuestion() {
        const { questions, index, answers } = state;
        const q = questions[index];
        const body = modal.querySelector('#quiz-body');
        const total = questions.length;

        setProgress((index / total) * 100);

        const notice =
            state.quiz.demo && index === 0
                ? `<div class="quiz-notice"><iconify-icon icon="lucide:flask-conical"></iconify-icon><span>${esc(
                      t('quiz.demoNotice')
                  )}</span></div>`
                : '';

        const intro =
            index === 0 && localized(state.quiz.intro)
                ? `<p class="quiz-intro"${dirAttrFor(state.quiz.intro)}>${esc(localized(state.quiz.intro))}</p>`
                : '';

        const options = q.options
            .map((opt, i) => {
                const checked = answers[index] === i ? ' checked' : '';
                const active = answers[index] === i ? ' is-selected' : '';
                return `
                    <label class="quiz-option${active}">
                        <input type="radio" name="quiz-q-${index}" value="${i}"${checked}>
                        <span class="quiz-option-marker">${String.fromCharCode(65 + i)}</span>
                        <span class="quiz-option-text"${dirAttrFor(opt)}>${esc(localized(opt))}</span>
                    </label>`;
            })
            .join('');

        body.innerHTML = `
            ${notice}
            ${intro}
            <p class="quiz-counter">${esc(t('quiz.question', { n: index + 1, total }))}</p>
            <h3 class="quiz-prompt"${dirAttrFor(q.prompt)}>${esc(localized(q.prompt))}</h3>
            <div class="quiz-options">${options}</div>
            <p class="quiz-hint" id="quiz-hint"></p>`;

        body.querySelectorAll('input[type="radio"]').forEach((input) => {
            input.addEventListener('change', () => {
                state.answers[state.index] = parseInt(input.value, 10);
                body.querySelectorAll('.quiz-option').forEach((l) =>
                    l.classList.toggle('is-selected', l.contains(input) && input.checked)
                );
                modal.querySelector('#quiz-hint').textContent = '';
                renderFoot();
            });
        });

        renderFoot();
        body.scrollTop = 0;
    }

    function renderFoot() {
        const { index, questions, answers } = state;
        const isLast = index === questions.length - 1;
        const answered = answers[index] != null;
        const foot = modal.querySelector('#quiz-foot');

        foot.innerHTML = `
            <button class="omega-btn omega-btn-ghost" id="quiz-prev"${index === 0 ? ' disabled' : ''}>
                <iconify-icon icon="lucide:chevron-${window.I18N && window.I18N.dir === 'rtl' ? 'right' : 'left'}"></iconify-icon>
                ${esc(t('quiz.prev'))}
            </button>
            <span class="quiz-dots">${questions
                .map(
                    (_, i) =>
                        `<span class="quiz-dot${i === index ? ' is-current' : ''}${
                            answers[i] != null ? ' is-done' : ''
                        }"></span>`
                )
                .join('')}</span>
            <button class="omega-btn omega-btn-primary" id="quiz-next"${answered ? '' : ' disabled'}>
                ${esc(isLast ? t('quiz.submit') : t('quiz.next'))}
                <iconify-icon icon="lucide:${
                    isLast ? 'check' : `chevron-${window.I18N && window.I18N.dir === 'rtl' ? 'left' : 'right'}`
                }"></iconify-icon>
            </button>`;

        foot.querySelector('#quiz-prev').addEventListener('click', () => {
            if (state.index > 0) {
                state.index--;
                renderQuestion();
            }
        });

        foot.querySelector('#quiz-next').addEventListener('click', () => {
            if (state.answers[state.index] == null) {
                modal.querySelector('#quiz-hint').textContent = t('quiz.selectAnswer');
                return;
            }
            if (state.index < state.questions.length - 1) {
                state.index++;
                renderQuestion();
            } else {
                submit();
            }
        });
    }

    async function submit() {
        const { questions, answers, quiz, book } = state;
        let correct = 0;
        const detail = questions.map((q, i) => {
            const ok = answers[i] === q.answer;
            if (ok) correct++;
            return { id: q.id, given: answers[i], expected: q.answer, correct: ok };
        });

        const score = Math.round((correct / questions.length) * 100);
        const need = quiz.passScore || (window.OmegaAccess ? window.OmegaAccess.passScore(book) : 70);
        const passed = score >= need;

        await window.OmegaDB.saveQuizAttempt({
            quizId: quiz.id,
            bookId: book.id,
            score,
            passed,
            answers: detail
        });

        if (passed) await window.OmegaAccess.grantFromQuiz(book, score);

        state.lastResult = { score, passed, need };
        renderResult(score, passed, need, detail);
    }

    function renderResult(score, passed, need, detail) {
        setProgress(100);
        const body = modal.querySelector('#quiz-body');
        const { questions } = state;

        const review = questions
            .map((q, i) => {
                const d = detail[i];
                const given = d.given != null ? localized(q.options[d.given]) : '—';
                const expected = localized(q.options[q.answer]);
                return `
                    <li class="quiz-review-item ${d.correct ? 'is-correct' : 'is-wrong'}">
                        <p class="quiz-review-prompt"${dirAttrFor(q.prompt)}>
                            <iconify-icon icon="lucide:${d.correct ? 'check-circle-2' : 'x-circle'}"></iconify-icon>
                            ${esc(localized(q.prompt))}
                        </p>
                        ${
                            d.correct
                                ? ''
                                : `<p class="quiz-review-line"><strong>${esc(t('quiz.yourAnswer'))}:</strong>
                                     <span${dirAttrFor(q.options[d.given] || '')}>${esc(given)}</span></p>`
                        }
                        <p class="quiz-review-line"><strong>${esc(t('quiz.correctAnswer'))}:</strong>
                            <span${dirAttrFor(q.options[q.answer])}>${esc(expected)}</span></p>
                        ${
                            localized(q.explanation)
                                ? `<p class="quiz-review-explain"${dirAttrFor(q.explanation)}>
                                     <strong>${esc(t('quiz.explanation'))}:</strong> ${esc(localized(q.explanation))}</p>`
                                : ''
                        }
                    </li>`;
            })
            .join('');

        body.innerHTML = `
            <div class="quiz-result ${passed ? 'is-pass' : 'is-fail'}">
                <div class="quiz-result-ring" style="--pct:${score}">
                    <span>${score}<small>%</small></span>
                </div>
                <h3>${esc(passed ? t('quiz.resultPass', { score }) : t('quiz.resultFail', { score }))}</h3>
                <p>${esc(
                    passed
                        ? t('quiz.passBody', { n: state.book.number })
                        : t('quiz.failBody', { pass: need })
                )}</p>
            </div>
            <h4 class="quiz-review-title">${esc(t('quiz.reviewTitle'))}</h4>
            <ul class="quiz-review">${review}</ul>`;

        const foot = modal.querySelector('#quiz-foot');
        foot.innerHTML = `
            <button class="omega-btn omega-btn-ghost" id="quiz-restart">
                <iconify-icon icon="lucide:rotate-ccw"></iconify-icon> ${esc(t('quiz.restart'))}
            </button>
            <button class="omega-btn omega-btn-primary" id="quiz-finish">
                ${esc(passed ? t('quiz.goToBook') : t('quiz.close'))}
            </button>`;

        foot.querySelector('#quiz-restart').addEventListener('click', () => start(state.book, state.onClose, true));
        foot.querySelector('#quiz-finish').addEventListener('click', () => {
            const cb = state.onClose;
            const result = state.lastResult;
            close();
            if (passed && cb) cb(result);
        });
    }

    /* -------------------------------- start ------------------------------ */

    /**
     * Launch the wizard for a book.
     * @param {object} book       book record from window.LIBRARY
     * @param {Function} [onClose] receives { score, passed } or null
     * @param {boolean} [reuse]   keep the already-loaded definition
     */
    async function start(book, onClose, reuse) {
        ensureModal();
        open();

        const bodyEl = modal.querySelector('#quiz-body');
        const footEl = modal.querySelector('#quiz-foot');
        footEl.innerHTML = '';
        bodyEl.innerHTML = `<p class="quiz-loading"><iconify-icon icon="svg-spinners:180-ring-with-bg"></iconify-icon> ${esc(
            t('reader.loading')
        )}</p>`;

        let quiz;
        try {
            quiz = reuse && state && state.quiz ? state.quiz : await load(quizUrlFor(book));
        } catch (err) {
            bodyEl.innerHTML = `<p class="quiz-error"><iconify-icon icon="lucide:alert-triangle"></iconify-icon> ${esc(
                t('reader.loadError')
            )}</p>`;
            console.error(err);
            return;
        }

        const perAttempt = quiz.questionsPerAttempt || quiz.questions.length;
        let questions = quiz.shuffle ? shuffled(quiz.questions) : quiz.questions.slice();
        questions = questions.slice(0, Math.min(perAttempt, questions.length));

        state = {
            quiz,
            book,
            questions,
            answers: new Array(questions.length).fill(null),
            index: 0,
            onClose,
            lastResult: null
        };

        renderHead();
        renderQuestion();
    }

    /** Prefetch a quiz so the gate can show its real pass score. */
    async function meta(book) {
        try {
            const q = await load(quizUrlFor(book));
            return { passScore: q.passScore || 70, count: q.questions.length, demo: !!q.demo, title: localized(q.title) };
        } catch (_) {
            return null;
        }
    }

    window.OmegaQuiz = { start, close, meta, load, quizUrlFor };
})();
