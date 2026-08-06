# W5D Academy

**SEO + Owned-Audience + High-Value Publishing Mastery — rebuilt for the answer-engine era.**
For the **HumanIT** department of **2030B** projects.
Curriculum **v2.0** · verified **2026-08**.

A static, client-only course site consisting of a marketing/landing page and a local-first course reader with a tree navigation, per-lesson progress, bookmarks and notes stored in IndexedDB.

---

## 1 · What's in this project

### Two entry pages

| Page | Purpose |
|---|---|
| `index.html` | Landing page. Hero, curriculum map (14 cards), tracks & spine, how-it-works tabs, featured course, roadmap, contact. Full mega-menu navigation. |
| `courses.html` | Course reader app shell. Sidebar tree of courses/lessons, prose reader, per-lesson notes, bookmarks panel, progress persisted to IndexedDB. |

### Course content files (`courses/*.html`)

Each course is a plain HTML file whose `<article>` block is fetched on-demand by the reader.

| File | Status | Contains |
|---|---|---|
| `courses/front-matter.html` | **Live** | 8 sections (why · governing question · tracks · standing rules · six-lesson spine · curriculum map · portfolio bet · risk register) |
| `courses/course-0.html` | **Live** | Decision Economics & Kill Criteria — 6 lessons + description + final (rubric + prompt) |
| `courses/course-1.html` | **Live** | Search Foundations in the Answer-Engine Era — 6 lessons + description + final |
| `courses/course-11.html` | **Partial** | Measurement & Decision Loops — Lessons 11.5, 11.6, final project, rubric, prompt (11.1–11.4 pending) |

### Supporting files

```
data/curriculum.js     Curriculum metadata — the single source of truth for the tree
js/db.js               IndexedDB wrapper (window.W5DDB)
js/academy.js          Reader logic — tree, hash routing, scroll-spy, notes, bookmarks
js/main.js             Landing-page logic — mega menu, tabs, theme, reveal, back-to-top
css/style.css          Shared: mega menu, curriculum cards, marketing sections, dark mode
css/academy.css        Reader-only: tree, chrome, .prose-w5d, side panels
```

---

## 2 · Public routes / URIs

All URIs are relative — the site is fully static.

### Landing (`index.html`)

| Anchor | Section |
|---|---|
| `#home` | Hero |
| `#curriculum` | Curriculum map (14 cards) |
| `#tracks` | Two tracks + six-lesson spine |
| `#spine` | The six-lesson spine block |
| `#workflow` | How-it-works tabs |
| `#about` | Featured course (C0) |
| `#roadmap` | Publication schedule (Parts 1–5) |
| `#contact` | Contact CTA |

### Reader (`courses.html`)

Hash routes: `#/<section-id>` or `#/<section-id>/<lesson-id>`

| Route | Loads |
|---|---|
| `courses.html` | Welcome pane |
| `courses.html#/front-matter` | Front Matter |
| `courses.html#/front-matter/fm-4` | FM · Standing rules (scroll-anchored) |
| `courses.html#/course-0` | Course 0 description |
| `courses.html#/course-0/c0-l4` | C0 · Lesson 0.4 (Kill criteria) |
| `courses.html#/course-1` | Course 1 description |
| `courses.html#/course-1/c1-l5` | C1 · Lesson 1.5 (Citation-worthiness) |
| `courses.html#/course-11` | Course 11 (partial — 11.5, 11.6, final) |
| `courses.html#/course-2` … `#/course-13` | Roadmap pane (no content yet) |

Section IDs are declared in `data/curriculum.js`. Lesson IDs and anchors match the `id` attributes in the `courses/*.html` files.

---

## 3 · Data model & storage

All learner state is **local** to the browser via **IndexedDB** — nothing is uploaded.

### Database: `w5d-academy` (v1)

| Object store | Key | Value shape |
|---|---|---|
| `progress` | `sectionId#lessonId` (string) | `{ key, sectionId, lessonId, state, updated }` — `state` in `{ 'completed', 'in-progress' }` |
| `bookmarks` | `sectionId#lessonId` (string) | `{ key, sectionId, lessonId, created }` |
| `notes` | `sectionId#lessonId` (string) | `{ key, sectionId, lessonId, text, updated }` |
| `settings` | `name` (string) | `{ name, value }` — e.g. `last-position`, `expanded-sections`, theme |

### Public API (`window.W5DDB`)

```js
await W5DDB.open();
await W5DDB.setProgress(sectionId, lessonId, state);
await W5DDB.getProgressMap();
await W5DDB.toggleBookmark(sectionId, lessonId);
await W5DDB.isBookmarked(sectionId, lessonId);
await W5DDB.getAllBookmarks();
await W5DDB.getNote(sectionId, lessonId);
await W5DDB.setNote(sectionId, lessonId, text);
await W5DDB.getAllNotes();
await W5DDB.getSetting(name); await W5DDB.setSetting(name, value);
await W5DDB.exportAll();     // → { progress, bookmarks, notes, settings }
await W5DDB.importAll(json); // ← merges into current DB
await W5DDB.wipe();          // clears every store
```

### Curriculum model (`window.CURRICULUM`)

```js
{
  version: '2.0',
  verified: '2026-08',
  title, subtitle, department,
  sections: [
    {
      id, code, track ('methods' | 'portfolio' | 'foundation'),
      title, summary, hours, prerequisite,
      file: 'courses/…html',
      status: 'available' | 'partial' | 'roadmap',
      lessons: [{ id, title, anchor }, …]
    },
    …
  ],
  getSection(id), allLessonIds()
}
```

`status` semantics:
- **available** — full content file present; all six lessons.
- **partial** — file exists but not every lesson body is delivered; visible with a "partial" tag.
- **roadmap** — no content file yet; the reader shows a synthesized "Coming next" pane.

---

## 4 · Feature checklist

### Implemented

- [x] Marketing landing page, fully rewritten for the course series (nav, hero, curriculum map, tracks, spine, how-it-works tabs, featured C0, roadmap, contact, footer).
- [x] **Mega menu** on the landing page — three panels (Curriculum · Tracks & method · Resources), click-to-open, click-away close, ESC close, resize/hashchange close, keyboard aria-expanded, no position bugs.
- [x] Mobile menu with accordion sub-sections.
- [x] Course reader shell (`courses.html`) with tree, search, legend, header actions, notes panel, bookmarks panel.
- [x] Front Matter, Course 0, Course 1 — full six-lesson content each.
- [x] Course 11 — **partial**: Lessons 11.5, 11.6, final project + rubric + prompt (11.1–11.4 pending).
- [x] Progress, bookmarks, notes — persisted in IndexedDB.
- [x] Continue banner (resume from last position).
- [x] Reading-progress bar + scroll-spy that keeps the tree in sync.
- [x] Export / import / wipe of all local state (JSON).
- [x] Light/dark theme, shared across pages via `localStorage['w5d-theme']`.
- [x] Roadmap pane rendered for `status: 'roadmap'` courses.
- [x] Cross-section prev/next pagination skipping non-available sections.

### Not yet implemented

- [ ] Lessons **11.1 – 11.4** (full lesson bodies) — the source document delivered only from the tail of 11.4 onward in this part.
- [ ] Courses **2 – 10** and **12 – 13** — scheduled by the user for later parts (2–3 → 4–6 → 7–10 → 11–13 + capstone).
- [ ] Server-hosted authentication or cross-device sync (out of scope — this is a static site).
- [ ] Full-text search inside lesson bodies (current search is over lesson titles).

### Recommended next steps

1. Deliver **Course 2** and **Course 3** as the next batch (per stated plan): create `courses/course-2.html` and `courses/course-3.html`, flip `status: 'roadmap'` → `'available'` in `data/curriculum.js`, populate the `lessons: []` arrays with `{ id, title, anchor }`.
2. Deliver the **remainder of Course 11** (11.1 – 11.4 full bodies); once done, change its `status: 'partial'` → `'available'` and remove the partial-notice callout from `courses/course-11.html`.
3. Add print stylesheets (a rubric-graded curriculum benefits from paper artefacts).
4. Add a compact "curriculum PDF export" that concatenates all `courses/*.html` articles.

---

## 5 · Local development

The reader uses `fetch()` and `IndexedDB`, both of which require an **HTTP origin**. Do **not** open the files with `file://` — nothing will load. Serve the folder with any static file server, for example:

```bash
python3 -m http.server 8080
# then open  http://localhost:8080/index.html
```

To deploy, use the **Publish** tab in this environment; it will host the folder as a static site.

---

## 6 · Design system quick reference

| Token | Value |
|---|---|
| Brand | `#6328FF` (Tailwind `brand-500`) |
| Accent | `#00C4FD` |
| Ink (dark bg) | `#0b0b1a` |
| Fonts | Inter (body), Plus Jakarta Sans (display), JetBrains Mono (code) |
| Icon system | [Iconify](https://iconify.design) via `iconify-icon` web component |
| CSS framework | Tailwind CSS via CDN + custom `css/style.css` / `css/academy.css` |
| Persistence | IndexedDB (`w5d-academy` db, v1, 4 object stores) |
| Routing | Hash-based (`#/<section>/<lesson>`) — no build step |

---

© W5D — HumanIT department · 2030B programme. Curriculum v2.0 · verified 2026-08.
