# Meta-Ω — Book Library

A **static, server-less book library** for the Meta-Ω series: a critical review
track of the Meta-X series. Content is authored as fully-vocalised Arabic
Markdown, compiled to HTML by a small Node script, and read in a client-only
reader with per-book access gating.

Three languages (**English default**, Arabic, French), automatic browser-language
detection and full RTL support.

The library is **static and works with no backend at all**. An *optional*
Cloudflare Worker (`worker/`) adds accounts, cross-device unlocks, file uploads,
payments and reader-published subdomains. When it is not deployed, or not
reachable, the cloud layer stays silent and the site behaves exactly as before
— no dead buttons, no failed requests in the console.

- **Live site:** `books.metax.academy` (Cloudflare Pages)
- **Optional API:** `api.metax.academy` (Cloudflare Worker → D1 + R2)
- **Setup guide:** [`CLOUDFLARE-SETUP.md`](CLOUDFLARE-SETUP.md)

---

## 1 · Quick start

```bash
# no dependencies to install — the build script is dependency-free
node tools/build-books.mjs        # content/**/*.md  →  books/*.html + data/library.js

python3 -m http.server 8080       # any static server works
# open http://localhost:8080/
```

There is **no bundler, no npm install and no build step at request time**.
`tools/build-books.mjs` is run manually and its output is committed.

---

## 2 · Architecture

```
content/<series>/<book-NN>/*.md   ← authored source (Arabic Markdown)
content/<series>/series.json      ← series metadata + access strategy
            │
            │   node tools/build-books.mjs
            ▼
books/<series>__<book-NN>.html    ← generated, one file per book
data/library.js                   ← generated, window.LIBRARY index
            │
            ▼
index.html    (landing page)      → js/main.js
library.html  (reader)            → js/library.js + js/library-ui.js
```

### Files

| Path | Role |
| --- | --- |
| `content/<series>/series.json` | Series metadata, per-book titles/track/hours, and the `accessStrategy[]` array. |
| `content/<series>/<book-NN>/*.md` | Authored chapters. Filename prefix sets the order. |
| `tools/md.mjs` | Dependency-free Markdown → HTML converter. |
| `tools/build-books.mjs` | Build pipeline. Emits `books/*.html` and `data/library.js`. |
| `books/*.html` | **Generated.** One document per book, each part wrapped in `<section id="…">`. Never hand-edit. |
| `data/library.js` | **Generated.** `window.LIBRARY` with `getSeries / allBooks / getBook / getChapter`. |
| `index.html` · `js/main.js` | Landing page: hero, library grid, access explainer, affiliate panel, roadmap. |
| `library.html` | Reader shell. |
| `js/library.js` | Reader **content**: routing, book tree, gate rendering, chapter rendering, pager. |
| `js/library-ui.js` | Reader **chrome**: panels, notes, bookmarks, sidebar, progress, export/import, boot. |
| `js/i18n.js` | `window.I18N` — en/ar/fr dictionaries, detection, RTL, `{placeholder}` interpolation. |
| `js/db.js` | `window.OmegaDB` — IndexedDB (`omega-library`, 8 stores). Sole persistence layer. |
| `js/access.js` | `window.OmegaAccess` — resolves and evaluates the access rule for a book. |
| `js/quiz.js` | QCM wizard (book 2 gate), built from a JSON question file. |
| `js/affiliate.js` | Referral codes, signed receipts, redemption (book 3 gate). |
| `js/affiliate-ui.js` | Affiliate panel — inline (`mount`) and modal (`start`). |
| `js/bitcoin.js` | Live BTC rate + step-by-step payment guide (book 4+ gate). |
| `js/api.js` | `window.OmegaAPI` — **optional** cloud client. Fails soft and no-ops when no Worker is configured. |
| `js/account-ui.js` | `window.OmegaAccountUI` — sign-in control + account panel. Renders nothing when `OmegaAPI` is disabled. |
| `css/omega.css` | Shared stylesheet: tokens, buttons, badges, cards, modals, quiz/affiliate/bitcoin, account panel. |
| `css/reader.css` | Reader stylesheet: app frame, tree, `.prose-omega` Arabic typography, gate, panels. |
| `_headers` · `_redirects` | Cloudflare Pages config: security headers, CSP, cache rules, friendly URLs. |
| `robots.txt` | Crawler policy. Keeps `/admin.html` and `/api/` out of search results. |
| `ads.txt` | AdSense authorised-sellers file. Replace the placeholder publisher id. |
| `admin.html` · `css/admin.css` · `js/admin-ui.js` · `js/admin-api.js` | **Content Studio** — the CMS. See [`ADMIN-GUIDE.md`](ADMIN-GUIDE.md). |
| `page.html` | Renderer for CMS-authored pages, fetched from the API at runtime. See [`PAGES-GUIDE.md`](PAGES-GUIDE.md). |
| `tools/pull-content.mjs` | Syncs CMS content from D1 back into `content/` so it re-enters the static build. |
| `worker/` | **Optional** Cloudflare Worker backend. See [`worker/README.md`](worker/README.md). |

---

## 2.1 · Optional cloud backend

```
  books.metax.academy            api.metax.academy
  ┌─────────────────┐   fetch    ┌───────────────────┐
  │ Pages (static)   │────────►│ Worker: metax-api │
  │ books, reader,   │ credentials│ auth · sync · pay │
  │ IndexedDB        │  included  │ files · tenants   │
  └─────────────────┘            └───┬─────────┬─────┘
                                     ▼         ▼
                                  D1        R2 bucket
                                 metax-db   metax-uploads
```

What an account changes for the reader:

- unlocks follow them between devices and survive cleared site data
- progress, notes and bookmarks are backed up
- referrals are counted **server-side**, so the book-3 gate is no longer
  self-reportable
- Markdown uploads, published at `<name>.metax.academy`
- GDPR export and one-click account deletion

The trust boundary is deliberate and documented in
[`worker/README.md`](worker/README.md): quiz passes are accepted from the client
(the quiz runs in the browser by design), while **affiliate** and **purchase**
unlocks are only ever written by the server — the latter exclusively by the
signature-verified Binance webhook.

---

## 2.2 · Optional CMS — the Content Studio

`/admin.html` is a role-based editor for series, books, Markdown chapters
and standalone pages. It is part of the same Pages deployment but speaks
only to the Worker, and it authenticates against its own `admin_users`
table — entirely separate from reader accounts.

```
  admin.html ──▶ /api/admin/* ──▶ D1 (cms_* tables)
                                       │
                                       ├──▶ /api/content/*   live JSON/HTML
                                       │
                                       └──▶ /api/admin/export
                                                  │
                                       tools/pull-content.mjs
                                                  │
                                                  ▼
                                            content/*.md ──▶ static build
```

**Why content is stored in D1 and exported, rather than written to git
directly:** the static site is generated by `tools/build-books.mjs`, a
Node script. A Worker has no filesystem and no child processes, so it
cannot run that builder — no Worker-based CMS can regenerate
`books/*.html`. So the CMS keeps content in D1, serves it live from
`/api/content/*`, and exports the whole corpus as the exact file tree the
builder expects. A developer runs `pull-content.mjs` + `build-books.mjs`
and commits, and the static path catches up.

That yields two publishing routes with an honest trade-off:

| | Live API | Export → static build |
| --- | --- | --- |
| Appears | Immediately | After a build + deploy |
| Needs a developer | No | Yes |
| Works if the Worker is down | No | Yes |
| Versioned in git | No | Yes |

Pages use the first; the canonical book corpus uses the second.

Authentication seeds one account from `ADMIN_DEFAULT_USER` /
`ADMIN_DEFAULT_PASS` (default `admin` / `ChangeMe!2026`) with
`must_change_password = 1`. That flag makes **every** admin route except
the password change itself return 403 `must_change_password`, so the
published default cannot be left in place — the requirement is enforced
server-side, not by the login screen.

Two roles: **editor** (all content and pages) and **admin** (also staff
management). Passwords are PBKDF2-HMAC-SHA256 at 210 000 iterations,
compared in constant time; sessions last 8 hours.

```bash
cd worker
npx wrangler d1 execute metax-db --file=admin-schema.sql --remote
npx wrangler secret put ADMIN_DEFAULT_PASS
npx wrangler deploy
# then open https://books.metax.academy/admin.html
```

Full documentation: **[`ADMIN-GUIDE.md`](ADMIN-GUIDE.md)** (installation,
roles, series/book/chapter CRUD, revisions, staff, API reference) and
**[`PAGES-GUIDE.md`](PAGES-GUIDE.md)** (managing pages and routing them).

---

## 3 · Adding content (the drop-in workflow)

This is the whole procedure for the next batch of Markdown files.

**1 · Drop the file** into the right book folder using the naming convention —
the numeric prefix is the sort key:

```
content/meta-omega/book-01/
  00-cover.md         # cover
  10-toc.md           # table of contents
  20-intro.md         # introduction
  30-chapter-01.md    # chapter 1
  31-chapter-02.md    # chapter 2
  …
  90-outro.md         # conclusion
  95-appendix.md      # appendix
```

**2 · Rebuild:**

```bash
node tools/build-books.mjs
```

**3 · Done.** No HTML, CSS or JS edits are needed. The build script:

- converts the Markdown, preserving all Arabic diacritics in the rendered text;
- derives each chapter's title, summary, heading list and reading time;
- mines the table of contents so **declared-but-unwritten** chapters still appear
  in the reader as `upcoming` placeholders;
- rewrites `data/library.js`, which every page reads at runtime.

Adding a **new book** means creating `content/<series>/book-04/` and adding a
matching entry under `books` in `series.json`. Adding a **new series** means a
new `content/<series>/` folder with its own `series.json`; the landing page and
reader both iterate `window.LIBRARY.series`, so they pick it up automatically.

> Diacritics are only ever stripped for slug generation and internal matching —
> never in anything the reader sees.

---

## 4 · Access strategy

Access rules are declared **per series**, positionally, in `series.json`:

```json
"accessStrategy": [
  { "mode": "free" },
  { "mode": "quiz", "quiz": "data/quizzes/meta-omega-book-02.json", "passScore": 70 },
  { "mode": "affiliate", "minAffiliates": 3 },
  { "mode": "purchase", "priceBTC": 1, "currency": "BTC" }
]
```

Entry *n* applies to book *n*; **the last entry repeats** for every further book.
So book 5, 6, 7… all inherit the purchase rule with no config change.

| Book | Mode | How it unlocks |
| --- | --- | --- |
| 1 | `free` | Always open. No form, no account, no payment. |
| 2 | `quiz` | Pass the QCM wizard (`passScore`, default 70%). Questions come from a JSON file. |
| 3 | `affiliate` | Confirm `minAffiliates` referrals. |
| 4+ | `purchase` | Pay `priceBTC` in Bitcoin and submit the transaction id. |

`js/access.js` is the single decision point. `evaluate(book)` returns:

```js
{ allowed, mode, reason, unlock, progress: { have, need }, rule }
```

`js/library.js` calls it **before any chapter is revealed**, so a locked book
shows the gate panel instead of content. Grants are written to IndexedDB
(`unlocks` store) by `grantFromQuiz`, `grantFromAffiliates` and
`grantFromPurchase`.

### 4.1 · QCM (book 2)

Questions live in `data/quizzes/<series>-<book>.json` and are trilingual:

```json
{
  "passScore": 70,
  "perAttempt": 6,
  "shuffle": true,
  "questions": [
    {
      "id": "q1",
      "prompt": "…",  "promptEn": "…",  "promptFr": "…",
      "options": [ { "id": "a", "text": "…", "textEn": "…", "textFr": "…" } ],
      "answer": "a",
      "explanation": "…"
    }
  ]
}
```

The current file is a **demo set** — replace the questions in place; no code
changes are required.

### 4.2 · Affiliate system (book 3)

There is no server, so referrals are proven with **signed receipts** rather than
a database lookup:

1. Each device self-generates a stable code (`OMG-XXXXXX`) held in IndexedDB.
2. The reader shares `library.html?ref=OMG-XXXXXX`.
3. A visitor arriving with `?ref=` gets a *pending* inbound row and a
   confirmation card. Confirming produces a **receipt**: base64url of
   `{v, code, visitorId, ts, sig}`, where `sig` is a SHA-256 digest over
   `SALT|code|visitorId|ts` (truncated), with a deterministic fallback hash on
   non-secure origins where WebCrypto is unavailable.
4. The receipt travels back to the referrer by same-device write, a
   `library.html?receipt=<token>` link (Web Share / WhatsApp / email / copy), or
   manual paste.
5. Redemption validates the signature and code ownership, and rejects
   `own-device` and `duplicate` receipts (de-duplicated by `visitorId`).

This makes casual self-referral inconvenient and tampering detectable while
staying entirely client-side. It is deliberately **not** a fraud-proof system —
that would require a server. `simulateReferral()` is exposed for demos.

### 4.3 · Bitcoin purchase (book 4+)

`js/bitcoin.js` reads the live rate from Binance's public ticker and renders a
five-step guide, then validates the submitted transaction id (64 hex chars) and
records the purchase with a mempool.space link.

> **Endpoint note.** `api.binance.com` answers **HTTP 451**
> ("Service unavailable from a restricted location") in several regions and sends
> **no** `Access-Control-Allow-Origin` header, so a browser on a static site
> cannot read it. We therefore try `data-api.binance.vision` first — Binance's
> official public market-data mirror, same `/api/v3` contract, key-less, and it
> *does* send `access-control-allow-origin: *` — then fall back to the primary
> hosts. The first host that answers is remembered for later calls.

`PAY_ADDRESS` in `js/bitcoin.js` is a **placeholder**; replace it with a real
receiving address before taking payments. Verification is currently
format-level only (a real deployment needs a server or a block-explorer API to
confirm the amount and confirmations).

---

## 5 · Internationalisation

`js/i18n.js` holds three dictionaries (`en`, `ar`, `fr`) of ~200 keys.

- **English is the default**; the browser's preferred language
  (`navigator.languages`) is detected on first visit and used if supported.
- A choice is remembered in `localStorage['omega-lang']`; `?lang=xx` overrides.
- Markup is annotated declaratively:

```html
<h1 data-i18n="hero.title">…</h1>
<p  data-i18n-html="intro.text">…</p>
<input data-i18n-attr="placeholder:reader.searchPlaceholder">
<span data-i18n="library.chapters" data-i18n-vars='{"n":12}'>…</span>
```

- Switching to Arabic sets `dir="rtl"`, swaps the body font to **Cairo**, and
  fires `i18n:change`; pages re-render their dynamic parts in response.
- Book/chapter titles resolve through `I18N.field(obj, 'title')`, which prefers
  `titleEn` / `titleFr` and falls back to the Arabic source.

### RTL implementation note

The npm package `tailwindcss-rtl` is a **PostCSS/Node plugin** — it calls
`require('tailwindcss/plugin')` and has no browser bundle (`/dist/index.js`
returns 404), so it cannot be loaded from a CDN `<script>` tag. Instead:

- an **inline Tailwind plugin** in both HTML files registers the same logical
  utilities (`.ms-*`, `.me-*`, `.ps-*`, `.pe-*`, `.start-*`, `.end-*`,
  `.text-start`, `.text-end`, `.border-s`, `.border-e`, `.float-*`);
- all hand-written CSS uses logical properties (`margin-inline-start`,
  `inset-inline-end`, `border-inline-start`, `text-align: start`).

One rule set serves both directions; `.omega-flip` mirrors directional icons.
Arabic paragraphs use a taller line-height (2.05 vs 1.75) to accommodate
diacritics.

---

## 6 · Local-first storage

Everything persists in IndexedDB (`omega-library`, via `window.OmegaDB`), across
8 stores: `progress`, `bookmarks`, `notes`, `settings`, `unlocks`, `affiliates`,
`quizzes`, `purchases`.

By default nothing is transmitted — no analytics, no cookies. The reader menu
offers **Export** (JSON download), **Import** and **Wipe**.

If the reader signs in to the optional backend, IndexedDB stays the fast local
path and the server becomes the durable copy: `js/api.js` merges server
entitlements down into `unlocks` on boot, and pushes locally-earned unlocks up
when `omega:unlocked` fires. Signing in is never required to read.

---

## 7 · Conventions

- **Never edit `books/*.html` or `data/library.js`** — they are generated.
  Edit the Markdown and rebuild.
- Terminology is *book* and *chapter* throughout (the earlier course/lesson
  naming is fully retired).
- Globals: `window.LIBRARY`, `OmegaDB`, `OmegaAccess`, `OmegaQuiz`,
  `OmegaAffiliate`, `OmegaAffiliateUI`, `OmegaBitcoin`, `OmegaLibraryReader`,
  `OmegaReaderUI`, `I18N`, and — optionally — `OmegaAPI`, `OmegaAccountUI`.
- Custom events: `i18n:change`, `omega:unlocked`, `omega:affiliate-change`,
  `omega:open-notes`, `omega:auth-change`, `omega:auth-result`, `omega:sync`.
- `omega:unlocked` and `omega:affiliate-change` are dispatched on **`document`**
  and bubble; `omega:auth-*` and `omega:sync` are dispatched on **`window`**.
  Listen on the right target — a non-bubbling CustomEvent sent to `document`
  never reaches `window`.
- Always announce a new unlock through `OmegaAccess.notifyUnlock()` rather than
  dispatching by hand: it emits the event once *and* mirrors the grant to the
  server when a session exists.
- Reader routes: `library.html?book=<bookId>&chapter=<chapterId>` (legacy
  `#/<bookId>/<chapterId>` still resolves; `#headingId` anchors work).

---

## 8 · Known limitations

- Without the optional backend, access grants are **per device**, because
  storage is local-only. Clearing site data resets them; use Export/Import to
  migrate, or sign in.
- Manual Bitcoin verification (`js/bitcoin.js`) checks transaction-id *format*
  only, not settlement. The Worker's Binance Pay flow does verify payment, via
  the signed webhook.
- Quiz passes remain client-reportable by design; see the trust-boundary note
  in § 2.1.
- The QCM file is a demo question set.
- The Tailwind Play CDN prints a production warning; compile Tailwind ahead of
  time for a real deployment. This is also what forces `'unsafe-inline'` and
  `'unsafe-eval'` into the CSP in `_headers`.
- `ads.txt`, `index.html` and `library.html` ship a placeholder AdSense
  publisher id — all three must be replaced before ads will serve.
- CMS content does not enter the static build by itself. Chapters edited in
  the studio are live on `/api/content/*` but `books/*.html` only changes
  after `pull-content.mjs` + `build-books.mjs` + a commit (§ 2.2).
- CMS pages (`page.html`) render client-side, so crawlers that do not run
  JavaScript — and most link-preview scrapers — see an empty shell. Make a
  page static when its search ranking or social preview matters; see
  [`PAGES-GUIDE.md`](PAGES-GUIDE.md) § 12.
- `/api/content/nav` returns the nav entries for published pages, but the
  headers in `index.html` / `library.html` are still hand-written HTML and
  do not consume it yet.
- CMS **pages** have no revision history; chapters keep 20 revisions.

---

## 9 · Deploying

The static site needs no build step; `books/*.html` and `data/library.js` are
committed. Full walkthrough — domain, email, SSL, AdSense, caching, WAF, Pages,
Worker, D1, R2, subdomains, monitoring — is in
[`CLOUDFLARE-SETUP.md`](CLOUDFLARE-SETUP.md).

```bash
# static site
npx wrangler pages deploy . --project-name=metax-books

# optional backend
cd worker && npm install && npm test && npm run deploy

# optional CMS (after the backend is up)
cd worker && npx wrangler d1 execute metax-db --file=admin-schema.sql --remote
npx wrangler secret put ADMIN_DEFAULT_PASS
```

---

## 10 · Documentation

| Document | Covers |
| --- | --- |
| [`README.md`](README.md) | This file — architecture, content workflow, conventions. |
| [`CLOUDFLARE-SETUP.md`](CLOUDFLARE-SETUP.md) | Infrastructure: domain, DNS, SSL, Pages, Worker, D1, R2, WAF, AdSense, monitoring. |
| [`ADMIN-GUIDE.md`](ADMIN-GUIDE.md) | The Content Studio: install, first sign-in and forced password change, roles, series/book/chapter CRUD, revisions, staff, audit log, API reference. |
| [`PAGES-GUIDE.md`](PAGES-GUIDE.md) | Managing pages: the three kinds of page, authoring, clean URLs, navigation, SEO, converting a CMS page to a static one. |
| [`worker/README.md`](worker/README.md) | The backend: routes, bindings, trust boundary, tests. |

## License

See [LICENSE](LICENSE).
