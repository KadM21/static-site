# Meta-Ω — Book Library

A **static, server-less book library** for the Meta-Ω series: a critical review
track of the Meta-X series. Content is authored as fully-vocalised Arabic
Markdown, compiled to HTML by a small Node script, and read in a client-only
reader with per-book access gating.

Three languages (**English default**, Arabic, French), automatic browser-language
detection, full RTL support, and no backend of any kind.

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
| `css/omega.css` | Shared stylesheet: tokens, buttons, badges, cards, modals, quiz/affiliate/bitcoin. |
| `css/reader.css` | Reader stylesheet: app frame, tree, `.prose-omega` Arabic typography, gate, panels. |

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

Nothing is ever transmitted — there is no server, no analytics and no cookies.
The reader menu offers **Export** (JSON download), **Import** and **Wipe**.

---

## 7 · Conventions

- **Never edit `books/*.html` or `data/library.js`** — they are generated.
  Edit the Markdown and rebuild.
- Terminology is *book* and *chapter* throughout (the earlier course/lesson
  naming is fully retired).
- Globals: `window.LIBRARY`, `OmegaDB`, `OmegaAccess`, `OmegaQuiz`,
  `OmegaAffiliate`, `OmegaAffiliateUI`, `OmegaBitcoin`, `OmegaLibraryReader`,
  `OmegaReaderUI`, `I18N`.
- Custom events: `i18n:change`, `omega:unlocked`, `omega:affiliate-change`,
  `omega:open-notes`.
- Reader routes: `library.html?book=<bookId>&chapter=<chapterId>` (legacy
  `#/<bookId>/<chapterId>` still resolves; `#headingId` anchors work).

---

## 8 · Known limitations

- Access grants are **per device**, because storage is local-only. Clearing site
  data resets them; use Export/Import to migrate.
- Bitcoin verification checks transaction-id *format* only, not settlement.
- The QCM file is a demo question set.
- The Tailwind Play CDN prints a production warning; compile Tailwind ahead of
  time for a real deployment.

## License

See [LICENSE](LICENSE).
