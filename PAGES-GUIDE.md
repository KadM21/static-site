# Managing Pages — Meta-Ω

How to create, publish and route standalone pages (About, Terms, Privacy,
FAQ, contact…) — the content that is not part of a course series.

**Companion:** [`ADMIN-GUIDE.md`](ADMIN-GUIDE.md) for signing in, roles and
course-series CRUD. **Infrastructure:** [`CLOUDFLARE-SETUP.md`](CLOUDFLARE-SETUP.md).

---

## Table of contents

1. [Three kinds of page](#1-three-kinds-of-page)
2. [How a CMS page reaches a reader](#2-how-a-cms-page-reaches-a-reader)
3. [Creating a page](#3-creating-a-page)
4. [Field reference](#4-field-reference)
5. [Writing the body](#5-writing-the-body)
6. [Clean URLs](#6-clean-urls)
7. [Adding a page to the navigation](#7-adding-a-page-to-the-navigation)
8. [Publishing, unpublishing, deleting](#8-publishing-unpublishing-deleting)
9. [SEO and indexing](#9-seo-and-indexing)
10. [Multilingual pages](#10-multilingual-pages)
11. [Editing the static pages](#11-editing-the-static-pages)
12. [Converting a CMS page into a static one](#12-converting-a-cms-page-into-a-static-one)
13. [Worked example: a Privacy page](#13-worked-example-a-privacy-page)
14. [Troubleshooting](#14-troubleshooting)
15. [Checklists](#15-checklists)

---

## 1. Three kinds of page

The site contains three different sorts of page, and they are managed in
three different ways. Most confusion comes from acting on the wrong one,
so identify it first.

| Kind | Examples | Lives in | Edited by | Deploy needed? |
|---|---|---|---|---|
| **Static hand-built** | `index.html`, `library.html` | git | A developer, in HTML | Yes |
| **Generated book pages** | `books/meta-omega__book-01.html` | git, **generated** | Nobody — regenerate them | Yes |
| **CMS pages** | About, Terms, FAQ | D1 `cms_pages` | Editors, in the studio | **No** |

> **Never hand-edit `books/*.html` or `data/library.js`.** They are build
> output. `node tools/build-books.mjs` overwrites them and your edit
> vanishes. Change the Markdown in `content/` — or the chapter in the
> studio — and rebuild.

**This guide is mostly about the third kind.** They need no developer and
no deploy: publish in the studio and the page is live. §11 covers the
static ones, and §12 covers promoting a CMS page to a static one.

---

## 2. How a CMS page reaches a reader

```
   Studio (Pages view)
        │  save
        ▼
   D1: cms_pages ── status='published' ──┐
                                         │
   Reader opens /p/about                 │
        │                                │
        ▼                                │
   _redirects: /p/*  →  /page.html?slug=:splat  (200, rewrite)
        │                                │
        ▼                                │
   page.html boots, reads the slug       │
        │                                │
        ├── fetch /api/content/pages/about ◀┘
        │        └─ returns { title, description, html, layout, noindex }
        ▼
   Renders title, description and body; sets <title>, meta description
   and (if flagged) a noindex robots tag
```

Three consequences worth knowing:

1. **Publishing is instant.** No build, no deploy — the next reader
   request sees the change (past a 60-second cache).
2. **A CMS page needs the API.** If the Worker is down, CMS pages do not
   render, while static pages still do. Anything critical belongs in §12.
3. **The body arrives as HTML, already rendered and escaped**
   server-side by the same `markdownToHtml()` the reader uses. `page.html`
   assigns it directly — that is the contract, not a shortcut. The client
   never renders untrusted Markdown itself.

---

## 3. Creating a page

Sign in to `/admin.html` → **Pages** → **New page**.

Both roles may manage pages — editors and admins alike (`page.write`).

1. **Title** — e.g. `Privacy Policy`.
2. **Slug** — e.g. `privacy`. Leave blank to derive it from the title.
3. **Description** — one or two lines; becomes the meta description.
4. **Body** — the Markdown (§5).
5. **Layout** — `page`, `wide` or `bare` (§4).
6. **Nav label** — set it only if the page belongs in the nav bar (§7).
7. **Status** — `draft` while writing, `published` when ready.
8. **Save**.

Then, for a clean URL, add one line to `_redirects` — §6. Without it the
page is still reachable at `/p/<slug>`.

### Reserved slugs

These collide with real paths and are rejected:

```
api  admin  books  assets  js  css  data  index  library
```

A page at `/admin` would shadow the studio; one at `/api` would shadow
the Worker. The check refuses them at creation rather than letting you
discover the clash in production.

---

## 4. Field reference

| Field | Column | Notes |
|---|---|---|
| **Slug** | `slug` | Unique. Lowercase, hyphens. The URL segment |
| **Title** | `title` | Primary title, shown as the `<h1>` |
| **Title (EN)** | `title_en` | Optional translation |
| **Title (FR)** | `title_fr` | Optional translation |
| **Description** | `description` | Meta description; also shown under the title |
| **Body** | `body` | Markdown source |
| **Layout** | `layout` | `page` (46rem, default), `wide` (68rem), `bare` |
| **Nav label** | `nav_label` | Non-empty ⇒ the page appears in `/api/content/nav` |
| **Nav position** | `nav_position` | Sort order in the nav; lower first |
| **Status** | `status` | `draft` or `published` |
| **No-index** | `noindex` | Ask search engines not to index this page |

`created_by` / `updated_by` / `updated_at` are stamped automatically and
shown in the studio.

### Choosing a layout

- **`page`** — 46rem measure, comfortable for prose. Use for Terms,
  Privacy, About.
- **`wide`** — 68rem. Use for tables, wide code samples, grids.
- **`bare`** — minimal chrome, for landing-style pages that supply their
  own structure.

---

## 5. Writing the body

Standard Markdown:

```markdown
## A heading

A paragraph with **bold**, *italic*, `inline code` and a
[link](https://example.com).

- a list
- another item

1. numbered
2. and so on

> A blockquote.

| Column | Column |
|--------|--------|
| cell   | cell   |

​```js
const example = 'fenced code';
​```

---
```

Notes:

- **Do not write an `<h1>`.** The title field renders it. Start body
  headings at `##` so the document keeps one top-level heading.
- **HTML is escaped, not interpreted.** Typing `<div>` shows the literal
  text. This is deliberate — pages are prose, and letting arbitrary HTML
  through a route editors can reach would be an XSS vector.
- `javascript:` URLs are stripped by `safeUrl()`.
- Images: `![alt](https://…)` with an absolute URL, or a path to a file
  already deployed under `/assets/`. Always write alt text.
- The **preview** is rendered by the server with the reader's own
  renderer, so what you see is exactly what ships.
- Bodies are capped at **512 KB**.

---

## 6. Clean URLs

A published page is immediately reachable at:

```
https://books.metax.academy/p/privacy
```

`/p/*` is wired up already, so **no deploy is needed** for a new page to
have a working, shareable URL. That is the recommended default.

For a top-level URL like `/privacy`, add a line to `_redirects`:

```
/privacy           /page.html?slug=privacy       200
```

Status `200` is a **rewrite**: the address bar keeps `/privacy` while
`page.html` is served. A `301`/`302` would visibly bounce the reader.

Commit and push — this one needs a Pages deploy, because `_redirects` is
a static file.

`_redirects` already carries commented examples:

```
# /about           /page.html?slug=about         200
# /terms           /page.html?slug=terms         200
# /faq             /page.html?slug=faq           200
```

Uncomment the ones you use.

> **There is deliberately no `/* /page.html 200` catch-all.** It would
> make every mistyped URL and every broken link render the page shell
> instead of a 404 — so genuine breakage would silently look like an
> unpublished page, and search engines would index infinite soft-404s.
> One explicit line per page is the cost of honest 404s.

### The existing `/privacy` and `/contact` rules

`_redirects` currently sends these to homepage anchors:

```
/privacy           /#privacy                     302
/contact           /#contact                     302
```

First match wins, so to serve a real CMS page at `/privacy` you must
**replace** that line, not add below it.

---

## 7. Adding a page to the navigation

Set a **Nav label** (and optionally a **Nav position**). The page then
appears in `GET /api/content/nav`:

```json
{ "nav": [ { "slug": "about", "label": "About", "position": 10 } ] }
```

Leave the nav label empty for pages that should exist without being
advertised — a policy page linked only from the footer, say.

Only **published** pages with a non-empty label are returned; unpublishing
removes it from the nav automatically, with no second step to forget.

> **Current status:** the API endpoint is live and correct, but the static
> headers in `index.html` / `library.html` are hand-written HTML and do
> not yet consume it. Until a developer wires `/api/content/nav` into the
> header, add nav links by editing those files directly (§11). Setting a
> nav label today is still worth doing — it records the intent and the
> endpoint is ready.

Nav responses are cached for 300 seconds; page responses for 60.

---

## 8. Publishing, unpublishing, deleting

### Publish

Set **Status** to `published` and save. Live within a minute.

### Unpublish — prefer this to deleting

Set the status back to `draft`. The page 404s for readers and drops out of
the nav, but every word is preserved and still editable.

`/api/content/pages/:slug` filters on `status = 'published'` in SQL, so a
draft cannot leak through any route.

Reach for this when something must come down *now*. It is instant and
reversible, whereas deleting is neither.

### Delete

Permanent. Pages have **no revision history** — unlike chapters, which
keep 20 revisions (see `ADMIN-GUIDE.md` §10). Once deleted, a page is
gone unless you hold an export.

Before deleting anything you might want back:

1. **Publish → Export** and keep `metax-content.json`; or
2. copy the Markdown body somewhere safe.

Also remove any `_redirects` line pointing at the slug, or that URL will
serve a page shell that fetches a 404.

---

## 9. SEO and indexing

Set from the page itself:

- **`<title>`** — `"<Title> · Meta-Ω"`.
- **Meta description** — from the Description field.
- **`noindex`** — when set, `page.html` injects
  `<meta name="robots" content="noindex, nofollow">` before the body is
  painted. Use for internal or placeholder pages.

Site-wide, `robots.txt` disallows `/page.html?` — the query-string form —
so search engines index the clean `/p/<slug>` URL rather than two
addresses for one page.

**A caveat worth stating plainly:** CMS pages are rendered by JavaScript.
Google generally executes JS, but other crawlers and most link-preview
scrapers do not — they will see the empty shell. For a page whose search
ranking or social preview genuinely matters (a marketing landing page, for
example), make it static: §12.

---

## 10. Multilingual pages

The site reads in Arabic, English and French. Two approaches:

### One page, translated titles

Fill **Title (EN)** and **Title (FR)**. The body remains single-language.
Good for short pages where the title carries the meaning.

### Separate pages per language

Create `about`, `about-en`, `about-fr` and link between them. Clumsier,
but each body is fully translated — usually the right answer for legal
text, where a partially translated page is worse than none.

**Direction is automatic.** `page.html` detects Arabic characters in the
title, description and body and sets `dir="rtl"` on those elements
individually — so an Arabic page reads right-to-left inside the LTR shell
without any per-page setting.

---

## 11. Editing the static pages

For `index.html` and `library.html` — homepage sections, the nav bar, the
footer — a developer edits HTML directly.

```bash
# 1. Edit
#    index.html    — homepage
#    library.html  — reader shell
#    css/omega.css — shared styles

# 2. Preview locally
python3 -m http.server 8080
#    → http://localhost:8080/

# 3. Commit and push; Pages deploys automatically
git add index.html library.html css/
git commit -m "content: update homepage"
git push
```

Conventions to respect:

- **Translatable text carries `data-i18n`**, resolved by `js/i18n.js`.
  Add the key to the i18n table as well as the markup, or the string will
  not translate.
- **Use logical CSS properties** — `margin-inline-start`, not
  `margin-left`. The site serves RTL and LTR from one stylesheet, and a
  physical property breaks one of the two directions.
- **Do not add a `Cache-Control` override** without checking `_headers`;
  HTML must revalidate or readers keep seeing yesterday's site.
- **Adding a new static page** means adding it to `_headers` (so it
  revalidates) and, if it should be found, to `sitemap.xml`.

### Regenerating the book pages

```bash
node tools/build-books.mjs      # rewrites books/*.html + data/library.js
```

Run this after any change under `content/`, then commit the generated
output alongside the source.

---

## 12. Converting a CMS page into a static one

Worth doing when a page needs to work without the API, rank in search, or
render for scrapers that do not execute JavaScript.

```bash
# 1. Fetch the rendered HTML
curl -s https://api.metax.academy/api/content/pages/about > /tmp/about.json

# 2. Create the static file, using library.html as the shell, and paste
#    the `html` field into the body.

# 3. Remove the CMS route so one URL does not have two sources
#    - delete the /about line from _redirects
#    - set the CMS page to `draft` (keep it as the editing copy) or delete it

# 4. Add the page to _headers so its HTML revalidates, and to sitemap.xml

# 5. Commit and push
```

Do step 3 properly. Leaving both live means two URLs serving the same
content that drift apart — and search engines picking whichever they
prefer.

---

## 13. Worked example: a Privacy page

**Goal:** a real privacy policy at `https://books.metax.academy/privacy`.

### Step 1 — write it in the studio

**Pages** → **New page**:

- **Title:** `Privacy Policy`
- **Slug:** `privacy`
- **Description:** `How Meta-Ω handles your data.`
- **Layout:** `page`
- **Nav label:** *(empty — footer-linked only)*
- **Status:** `draft`
- **Body:**

```markdown
## What we store

Your reading progress, bookmarks and notes are stored **in your own
browser**. They are not sent to a server unless you create an account
and enable sync.

## If you create an account

We store your email address, your entitlements, and the reading progress
you choose to sync.

## Analytics and advertising

This site serves ads through Google AdSense, which sets its own cookies.
See [Google's policy](https://policies.google.com/technologies/ads).

## Getting your data out

Signed-in readers can export everything we hold from the account panel.

## Contact

Write to us via the contact link on the homepage.
```

Save, then check the preview.

### Step 2 — publish

Status → `published` → save. Live at `/p/privacy` immediately.

### Step 3 — claim `/privacy`

`_redirects` currently has:

```
/privacy           /#privacy                     302
```

Replace it (first match wins) with:

```
/privacy           /page.html?slug=privacy       200
```

```bash
git add _redirects
git commit -m "content: serve the CMS privacy page at /privacy"
git push
```

### Step 4 — verify

```bash
curl -sI https://books.metax.academy/privacy | head -1
# HTTP/2 200

curl -s https://api.metax.academy/api/content/pages/privacy | head -c 200
```

Then open it in a browser and confirm the title, the body and — if you
set one — the RTL direction.

---

## 14. Troubleshooting

**The page 404s.**
Work down this list:
1. Status is `published`, not `draft`.
2. The slug in the URL matches the slug on the page, exactly — matching
   is case-sensitive.
3. `/p/<slug>` works. If it does and `/<slug>` does not, the `_redirects`
   line is missing or was never deployed.
4. An earlier `_redirects` rule is not matching first (§6).

**`/p/<slug>` works but `/<slug>` does not.**
The `_redirects` line is missing, still commented out, or the deploy has
not finished. `_redirects` is static — it needs a Pages deploy.

**The shell renders but the body is empty.**
`page.html` loaded, the API call did not. Open the console and look at
`/api/content/pages/<slug>`: a 404 means unpublished or wrong slug; a CORS
or network error means the Worker or the `connect-src` in `_headers`.

**Old content after editing.**
Page responses cache for 60 seconds and nav for 300. Wait, or hard-reload.
If it persists past a few minutes, purge the Cloudflare cache.

**`"<slug>" is a reserved path`.**
Pick another slug (§3).

**`Slug already exists`.**
Slugs are unique. Find the existing page — it may be a draft you forgot.

**HTML in my body shows as text.**
Intended (§5). Use Markdown; raw HTML is escaped by design.

**The page is not in the nav.**
Set a **Nav label**, and note that the static headers do not yet consume
`/api/content/nav` (§7) — add the link by hand for now.

**Arabic renders left-to-right.**
Direction is detected from the text. If a page is mostly Latin with an
Arabic passage, the heuristic follows the majority; split it into two
pages, or have a developer wrap the passage.

**I deleted a page by mistake.**
Pages have no revision history (§8). Restore from an export if you have
one; otherwise it must be rewritten. This is why unpublishing is the
better habit.

---

## 15. Checklists

### Publishing a new page

- [ ] Title, slug, description filled in
- [ ] Body written; preview checked
- [ ] Layout suits the content
- [ ] Nav label set, or deliberately left empty
- [ ] `noindex` set if the page should stay out of search
- [ ] Status → `published`
- [ ] `/p/<slug>` verified in a browser
- [ ] `_redirects` line added and pushed, if a top-level URL is wanted
- [ ] Added to `sitemap.xml` if it should be found

### Taking a page down

- [ ] Status → `draft` (prefer this to deleting)
- [ ] Export first if deleting for good
- [ ] Remove any `_redirects` line for the slug
- [ ] Remove links to it from the nav and footer

### Routine review

- [ ] No stale drafts that should have shipped
- [ ] `_redirects` lines all point at pages that still exist
- [ ] Legal pages still accurate
- [ ] An export saved as a backup

---

## Quick reference

| Task | Where |
|---|---|
| Create/edit a CMS page | `/admin.html` → **Pages** |
| Default URL | `/p/<slug>` — works with no deploy |
| Top-level URL | Add `/<slug> /page.html?slug=<slug> 200` to `_redirects` |
| Add to the nav | Set **Nav label** (see §7 caveat) |
| Take a page down | Status → `draft` |
| Back up | **Publish** → **Export** |
| Edit the homepage | `index.html`, in git |
| Rebuild book pages | `node tools/build-books.mjs` |

| Setting | Value |
|---|---|
| Reserved slugs | `api admin books assets js css data index library` |
| Layouts | `page` (46rem), `wide` (68rem), `bare` |
| Page cache | 60 s |
| Nav cache | 300 s |
| Max body | 512 KB |
| Revision history | **None** for pages (chapters keep 20) |
