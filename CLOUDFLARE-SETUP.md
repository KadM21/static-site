# Cloudflare Setup — metax.academy

A step-by-step guide to running the Meta-Ω library on Cloudflare: the
static site on Pages, an API on Workers, data in D1, files in R2, and
mail through Email Routing.

**Current state:** the static library is already deployed to Pages at
`books.metax.academy`. Everything below either configures that zone or
adds the Worker backend beside it.

---

## What you are building

```
                        ┌──────────────────────────────┐
   reader's browser ──► │  books.metax.academy         │  Cloudflare Pages
                        │  static library, HTML/CSS/JS │  (already live)
                        └──────────────┬───────────────┘
                                       │ fetch(credentials: 'include')
                                       ▼
                        ┌──────────────────────────────┐
                        │  api.metax.academy           │  Worker: metax-api
                        │  auth · sync · files · pay   │
                        └───┬─────────┬─────────┬──────┘
                            │         │         │
                     ┌──────▼──┐ ┌────▼───┐ ┌───▼──────────┐
                     │ D1      │ │ R2     │ │ Email Routing│
                     │ metax-db│ │uploads │ │ info@…       │
                     └─────────┘ └────────┘ └──────────────┘
                                       │
                        ┌──────────────▼───────────────┐
                        │  *.metax.academy             │  same Worker,
                        │  reader-published pages      │  tenant routes
                        └──────────────────────────────┘
```

Two hostnames, one Worker. The Worker decides what to do from the
`Host` header: `api.` serves JSON, anything else serves a tenant page.

---

## Order of work

Phases 1–3 are prerequisites. Phase 8 is the biggest step. Everything
else can be done in any order once the domain resolves.

| Phase | What | Needs |
|---|---|---|
| [1](#phase-1--activate-the-domain) | Domain on Cloudflare nameservers | registrar access |
| [2](#phase-2--email) | Email Routing + DMARC | Phase 1 |
| [3](#phase-3--ssltls) | SSL/TLS hardening | Phase 1 |
| [4](#phase-4--adsense) | AdSense compatibility | Phase 3 |
| [5](#phase-5--performance) | Caching and minification | Phase 1 |
| [6](#phase-6--security) | WAF, rate limits, headers | Phase 1 |
| [7](#phase-7--pages-deployment) | Pages + custom domain | Phase 1 |
| [8](#phase-8--the-worker-backend) | Worker, D1, R2, OAuth | Phase 7 |
| [9](#phase-9--saas-subdomains) | Wildcard tenant pages | Phase 8 |
| [10](#phase-10--monitoring) | Metrics, logs, health checks | Phase 8 |
| [11](#phase-11--additional-features) | Payments, GDPR, cron | Phase 8 |
| [12](#phase-12--free-tier-limits) | What the free plan covers | — |
| [13](#phase-13--maintenance) | Routine ops and emergencies | — |
| [14](#phase-14--dns-summary) | The complete DNS table | — |

---

## Phase 1 — Activate the domain

The zone must be served by Cloudflare's nameservers before any of the
rest works.

### 1.1 Add the site

1. Cloudflare dashboard → **Add a site** → `metax.academy`
2. Pick the **Free** plan.
3. Cloudflare scans existing DNS and shows the nameservers assigned to
   your zone. They are per-account — yours will look like:

   ```
   boyd.ns.cloudflare.com
   veronica.ns.cloudflare.com
   ```

   Use the pair the dashboard actually shows you, not the pair above.

### 1.2 Point the registrar (OVH)

1. OVH Manager → **Domain names** → `metax.academy` → **DNS servers**
2. **Modify DNS servers** → choose *Use custom DNS servers*
3. Enter both Cloudflare nameservers, remove the OVH ones, save.

Two things that catch people out:

- **Do not add glue records.** These nameservers are not in your domain,
  so glue is neither needed nor valid.
- **Do not delete the DNS zone at OVH.** Just stop using it as
  authoritative. Deleting it during propagation causes an outage window.

### 1.3 Wait, then verify

Propagation is usually under an hour but the TTL on the old delegation
can stretch it to 24–48 hours.

```bash
# Ask a public resolver, not your own cache
dig @8.8.8.8 NS metax.academy +short

# Expect your two Cloudflare nameservers. Until then you may see ovh.net.
```

Cloudflare emails you when the zone goes **Active**. Nothing below this
point will work reliably before then.

---

## Phase 2 — Email

Cloudflare Email Routing forwards inbound mail for free. It does **not**
give you a mailbox — outbound mail needs either Workers' `cloudflare:email`
binding or a third-party host (§2.5).

### 2.1 Enable routing

1. Zone → **Email** → **Email Routing** → **Get started**
2. Cloudflare offers to add the required MX and TXT records — accept.
   This creates:

   ```
   MX   metax.academy   route1.mx.cloudflare.net   priority 12
   MX   metax.academy   route2.mx.cloudflare.net   priority 47
   MX   metax.academy   route3.mx.cloudflare.net   priority 92
   TXT  metax.academy   "v=spf1 include:_spf.mx.cloudflare.net ~all"
   ```

   Priorities are assigned by Cloudflare and may differ; leave them alone.

### 2.2 Verify a destination

1. **Destination addresses** → **Add destination**
2. Enter your real inbox (e.g. a Gmail address).
3. Click the verification link Cloudflare sends. **Unverified
   destinations silently drop mail** — this step is not optional.

### 2.3 Create the address

1. **Routing rules** → **Create address**
2. Custom address `info@metax.academy` → *Send to* → your verified inbox.

### 2.4 Catch-all

**Catch-all address** → enable → send to the same inbox. This picks up
`contact@`, `hello@`, and anything else people guess at. If it turns into
a spam funnel, disable it and add named addresses instead.

### 2.5 Sending mail

Email Routing is inbound only. To send:

**Option A — from the Worker** (requires Workers Paid, $5/mo, 3,000
messages/month included):

```toml
# worker/wrangler.toml
[[send_email]]
name = "SEND_EMAIL"
destination_address = "you@example.com"
```

```js
import { EmailMessage } from 'cloudflare:email';
// env.SEND_EMAIL.send(new EmailMessage(from, to, rawMimeMessage))
```

**Option B — a real mailbox** if you need to reply as `info@`:

| Provider | Cost | Note |
|---|---|---|
| Zoho Mail | free for 1 user | 5 GB, custom domain, webmail |
| Google Workspace | ~$6/user/mo | full Gmail |
| Microsoft 365 | ~$6/user/mo | Outlook + Office |
| Fastmail | ~$5/user/mo | no ads, good IMAP |

Pointing MX at a mailbox provider **replaces** Email Routing — you cannot
run both on the same domain.

### 2.6 DMARC

Add a TXT record and tighten it over a few weeks. Going straight to
`reject` will bounce legitimate mail you have forgotten about.

```
# Week 1 — observe only
TXT  _dmarc.metax.academy  "v=DMARC1; p=none; rua=mailto:info@metax.academy"

# Week 2–3 — once reports look clean
TXT  _dmarc.metax.academy  "v=DMARC1; p=quarantine; rua=mailto:info@metax.academy"

# Week 4+ — enforce
TXT  _dmarc.metax.academy  "v=DMARC1; p=reject; rua=mailto:info@metax.academy"
```

Read the aggregate reports at each stage. Verify with
[dmarcian](https://dmarcian.com/dmarc-inspector/) or
[MXToolbox](https://mxtoolbox.com/dmarc.aspx).

### 2.7 Optional: log messages to D1

The schema already contains a table for this if you want an audit trail:

```sql
CREATE TABLE IF NOT EXISTS email_records (
    id         TEXT PRIMARY KEY,
    direction  TEXT NOT NULL,     -- 'in' | 'out'
    from_addr  TEXT NOT NULL,
    to_addr    TEXT NOT NULL,
    subject    TEXT,
    status     TEXT,
    created_at TEXT NOT NULL
);
```

---

## Phase 3 — SSL/TLS

Zone → **SSL/TLS**.

| Setting | Value | Why |
|---|---|---|
| Encryption mode | **Full (strict)** | Validates the origin certificate. Pages and Workers always present a valid one, so strict costs nothing. |
| Always Use HTTPS | On | Redirects `http://` at the edge. |
| Minimum TLS Version | **1.2** | 1.0/1.1 are deprecated and fail PCI. |
| TLS 1.3 | On | Faster handshake. |
| Opportunistic Encryption | On | Harmless upgrade for capable clients. |
| Automatic HTTPS Rewrites | On | Fixes stray `http://` references in HTML. |

**Do not use Flexible mode.** It fetches your origin over plain HTTP,
which breaks `Secure` cookies and creates a redirect loop with
`Always Use HTTPS`.

### HSTS

**Edge Certificates** → **HTTP Strict Transport Security** → Enable.

```
max-age:            12 months (31536000)
includeSubDomains:  on
preload:            off  ← leave off until you are sure
No-Sniff:           on
```

`includeSubDomains` commits **every** `*.metax.academy` name to HTTPS.
That is fine here since Pages and Workers are HTTPS-only, but it will
break any future subdomain you serve over HTTP. `preload` is very hard
to undo — enable it only when the setup is settled.

The repository's `_headers` file also sends HSTS. Both together are
harmless; the edge setting is the one that applies to redirects.

---

## Phase 4 — AdSense

Cloudflare's default optimisations interfere with AdSense verification.
Two must be off.

### 4.1 Turn off Rocket Loader

Zone → **Speed** → **Optimization** → **Content Optimization** →
**Rocket Loader: Off**

Rocket Loader defers and rewrites script execution. The AdSense crawler
loads your page, does not find `adsbygoogle.js` where it expects it, and
reports the tag as missing. Verification fails with no useful error.

### 4.2 Turn off Bot Fight Mode

Zone → **Security** → **Bots** → **Bot Fight Mode: Off**

It challenges Google's ad crawler, which shows up as crawler errors and
unfilled inventory in AdSense.

### 4.3 Watch Browser Integrity Check

Zone → **Security** → **Settings** → **Browser Integrity Check**

Leave it on initially. If AdSense reports crawler errors, turn it off and
re-check. It rarely causes trouble but it is the next thing to try.

### 4.4 What is safe to leave on

| Feature | Safe? | Note |
|---|---|---|
| Auto Minify | Yes | Does not touch external scripts. |
| Brotli | Yes | Transport-level only. |
| Polish / WebP | Yes | Your images, not ad creatives. |
| Caching | Yes | Ad requests are uncacheable and bypass automatically. |
| WAF managed rules | Yes | Ad domains are not blocked by default. |
| Early Hints | Yes | Only preconnect/preload hints. |
| **Rocket Loader** | **No** | Breaks tag detection. |
| **Bot Fight Mode** | **No** | Challenges the ad crawler. |
| Email Obfuscation | Caution | Rewrites `mailto:` in HTML; harmless for ads. |

### 4.5 Verification checklist

This repository already satisfies the code-side requirements. Substitute
your real publisher id in both places before applying:

- [x] **Script in `<head>`** — `index.html` and `library.html` both carry
      `<script async src="…adsbygoogle.js?client=ca-pub-XXXXXXXXXXXXXXXX"
      crossorigin="anonymous">` inside `<head>`.
- [x] **`/ads.txt` at the root** — `ads.txt` exists and `_headers` forces
      `Content-Type: text/plain`, without which Google ignores it.
- [x] **CSP allows AdSense** — `_headers` lists
      `pagead2.googlesyndication.com`, `googleads.g.doubleclick.net`,
      `tpc.googlesyndication.com` and `ep2.adtrafficquality.google` in
      `script-src`/`frame-src`. A restrictive CSP is the most common cause
      of silently blank ad slots.
- [x] **Real page structure** — semantic headings, substantial original
      text, working navigation, three languages. AdSense rejects thin or
      auto-generated pages.
- [x] **Cloudflare compatibility** — §4.1 and §4.2 above.
- [ ] **Publisher id replaced** — search for `ca-pub-XXXXXXXXXXXXXXXX` in
      `index.html`, `library.html` and `ads.txt` and replace all three.
      They must match exactly.
- [ ] **Ad units placed** — add slots where you want them:

      ```html
      <ins class="adsbygoogle"
           style="display:block"
           data-ad-client="ca-pub-XXXXXXXXXXXXXXXX"
           data-ad-slot="1234567890"
           data-ad-format="auto"
           data-full-width-responsive="true"></ins>
      <script>(adsbygoogle = window.adsbygoogle || []).push({});</script>
      ```

      `data-ad-format="auto"` plus `data-full-width-responsive="true"`
      keeps units readable on mobile, which the policy requires.
- [ ] **Do not place ads inside the reader pane** — mid-content ads in a
      long Arabic RTL body hurt readability and risk an accidental-click
      policy flag. Put them between sections instead.

Verify after deploying:

```bash
curl -s https://books.metax.academy/ads.txt
curl -sI https://books.metax.academy/ads.txt | grep -i content-type
# expect: content-type: text/plain; charset=utf-8

curl -s https://books.metax.academy/ | grep -o 'ca-pub-[0-9]*'
```

---

## Phase 5 — Performance

### 5.1 Speed settings

Zone → **Speed** → **Optimization**:

| Setting | Value |
|---|---|
| Auto Minify (JS, CSS, HTML) | On |
| Brotli | On |
| Early Hints | On |
| Rocket Loader | **Off** (see §4.1) |
| HTTP/2, HTTP/3 (QUIC) | On |
| 0-RTT Connection Resumption | On |

### 5.2 Browser cache

Zone → **Caching** → **Configuration** → **Browser Cache TTL:
4 hours** or more.

The `_headers` file in this repository sets more precise per-path values
which override the zone default for Pages responses.

### 5.3 Cache rules

Zone → **Caching** → **Cache Rules** → **Create rule**

**Rule: static assets**

```
Name:  Cache static assets
When:  (http.request.uri.path matches "\.(css|js|jpg|jpeg|png|gif|webp|svg|woff2?|ttf|eot|ico)$")
Then:  Eligible for cache
       Edge TTL:    1 month
       Browser TTL: 1 day
```

**Rule: never cache the API**

```
Name:  Bypass cache for API
When:  (http.host eq "api.metax.academy")
Then:  Bypass cache
```

The second rule matters. Without it a proxied Worker response can be
cached at the edge and one reader's `/api/auth/me` may be served to
another. The Worker sends `Cache-Control: no-store` on JSON, but an
explicit bypass rule is the belt to that braces.

### 5.4 Images

Zone → **Speed** → **Optimization** → **Image Optimization**:

- **Polish: Lossy** — recompresses your images at the edge.
- **WebP: On** — serves WebP to browsers that accept it.

Both are free-plan features. Cloudflare Images (paid) additionally gives
resizing and variants, which this site does not need.

---

## Phase 6 — Security

### 6.1 WAF

Zone → **Security** → **WAF** → **Managed rules** → deploy the
**Cloudflare Managed Ruleset**. Leave it in default mode; review the
Security Events log after a day for false positives.

### 6.2 Rate limiting

Zone → **Security** → **WAF** → **Rate limiting rules**. The free plan
allows one rule; the others need a paid plan, so create them in this
order of importance.

**Rule 1 — general API** (create this one first)

```
Name:        API rate limit
When:       (http.request.uri.path contains "/api/")
Rate:        50 requests per 10 seconds
Per:         IP address
Action:      Block
Duration:    60 seconds
```

**Rule 2 — auth endpoints** (credential stuffing)

```
Name:        Auth rate limit
When:       (http.request.uri.path contains "/api/auth/")
Rate:        10 requests per 60 seconds
Per:         IP address
Action:      Managed Challenge
```

**Rule 3 — uploads** (R2 cost control)

```
Name:        Upload rate limit
When:       (http.request.uri.path eq "/api/upload")
Rate:        5 requests per 60 seconds
Per:         IP address
Action:      Block
Duration:    300 seconds
```

### 6.3 Security headers

Already implemented in `_headers` for Pages, and in the Worker for tenant
pages. For reference:

| Header | Value | Protects against |
|---|---|---|
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` | protocol downgrade |
| `X-Frame-Options` | `SAMEORIGIN` | clickjacking |
| `X-Content-Type-Options` | `nosniff` | MIME confusion |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | referrer leakage |
| `Permissions-Policy` | `geolocation=(), microphone=(), camera=()` | unwanted API access |
| `Content-Security-Policy` | see `_headers` | XSS, injection |

The CSP is the one to watch. It currently allows `'unsafe-inline'` and
`'unsafe-eval'` in `script-src` because the pages use the Tailwind Play
CDN, which compiles classes in the browser. To remove both: build
Tailwind ahead of time, move the inline bootstrap blocks into files, then
delete the keywords.

### 6.4 DDoS

Zone → **Security** → **DDoS** — enabled by default at L3/4 and L7, with
no configuration needed on the free plan. Under attack, raise
**Security Level** to *I'm Under Attack* (§13.2).

### 6.5 Zero Trust for admin paths (optional)

Free for up to 50 users. If you later add an admin surface:

1. Cloudflare **Zero Trust** → **Access** → **Applications** →
   **Add an application** → *Self-hosted*
2. Domain: `admin.metax.academy` (or a path on an existing host)
3. Policy: *Allow* → *Emails* → your address
4. Identity provider: One-time PIN, or Google/GitHub

> **Note on hosted route access:** if this project is deployed through
> Genspark's hosted deployment rather than plain Pages, route admission is
> configured through the platform's access-rules tooling instead of Zero
> Trust, and is enforced by the platform dispatcher. Do not implement
> route access in application JavaScript either way.

---

## Phase 7 — Pages deployment

Already done for `books.metax.academy`; recorded here for redeploys.

### 7.1 Three ways to deploy

**A — Git integration** (recommended: every push deploys)

1. **Workers & Pages** → **Create application** → **Pages** →
   **Connect to Git**
2. Pick the repository and branch.
3. Build settings for this project:

   ```
   Framework preset:     None
   Build command:        (leave empty)
   Build output dir:     /
   Root directory:       /
   ```

   The site is plain static files. There is no build step — the book JSON
   in `books/` is committed, generated by `node tools/build-books.mjs`
   when content changes.

**B — Wrangler CLI**

```bash
npm install -g wrangler
wrangler login
cd /path/to/repo
wrangler pages deploy . --project-name=metax-books
```

**C — Direct upload** — drag the folder onto the Pages dashboard. Fine
for a one-off, but there is no history to roll back to.

### 7.2 Custom domain

1. Pages project → **Custom domains** → **Set up a custom domain**
2. Enter `books.metax.academy`
3. Cloudflare adds the CNAME automatically because the zone is on the
   same account. The certificate is issued within a few minutes.

### 7.3 Routing

`_redirects` in this repository handles friendly URLs (`/read`,
`/read/<book>`) and legacy paths.

It deliberately does **not** contain a SPA catch-all:

```
# NOT used here — this is a multi-page site
/*    /index.html    200
```

That line would turn every genuine 404 into the homepage, hiding broken
links from you and from search engines.

### 7.4 Apex redirect

To send `metax.academy` → `books.metax.academy`:

Zone → **Rules** → **Redirect Rules** → **Create rule**

```
Name:      Apex to books
When:      (http.host eq "metax.academy")
Then:      Dynamic redirect
           Expression: concat("https://books.metax.academy", http.request.uri.path)
           Status: 301
           Preserve query string: on
```

This needs a proxied DNS record at the apex for the edge to have
something to intercept — see [Phase 14](#phase-14--dns-summary).

---

## Phase 8 — The Worker backend

Everything in this phase concerns the `worker/` directory.

### 8.1 What is in the repository

```
worker/
├── wrangler.toml          Worker config: bindings, vars, cron
├── package.json           scripts + wrangler devDependency
├── schema.sql             D1 schema — 10 tables, idempotent
├── test/run.mjs           67 unit tests, plain Node
└── src/
    ├── index.js           router, hostname dispatch, scheduled()
    └── lib/
        ├── auth.js        JWT (HS256/WebCrypto), CORS, cookies, getUser
        ├── auth-routes.js Google + GitHub OAuth, /me, /logout
        ├── sync.js        IndexedDB↔D1 sync, entitlements, referrals
        ├── binance.js     rate proxy, Pay order, signed webhook
        ├── uploads.js     Markdown → R2, validation and limits
        ├── subdomains.js  tenant provisioning + Markdown rendering
        ├── gdpr.js        data export, account deletion
        └── apikeys.js     API key create/list/revoke
```

No npm dependencies ship to the edge — JWT, HMAC and hashing all use
WebCrypto.

### 8.2 API routes

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/health` | — | binding status, uptime check |
| GET | `/api/rate` | — | BTC/USDT quote, 60 s edge cache |
| GET | `/api/auth/google` | — | start Google OAuth |
| GET | `/api/auth/google/callback` | — | finish Google OAuth |
| GET | `/api/auth/github` | — | start GitHub OAuth |
| GET | `/api/auth/github/callback` | — | finish GitHub OAuth |
| GET | `/api/auth/me` | cookie | current user + entitlements + sites |
| POST | `/api/auth/logout` | cookie | clear the session |
| POST | `/api/sync` | session | push a snapshot + quiz claims |
| GET | `/api/sync` | session | pull the newest snapshot |
| GET | `/api/entitlements` | session | server-side unlock list |
| GET/POST | `/api/referrals/code` | session | this reader's referral code |
| POST | `/api/referrals/claim` | — | credit a referrer (visitor has no account) |
| GET | `/api/referrals` | session | confirmed count, grants the gate |
| POST | `/api/binance-pay` | session | create a payment order |
| POST | `/api/binance-webhook` | signature | payment confirmation → unlock |
| GET | `/api/orders` | session | this reader's orders |
| POST | `/api/upload` | session | Markdown → R2 |
| GET | `/api/files` | session | list uploads |
| GET | `/api/files/:id` | session | download one file |
| DELETE | `/api/files/:id` | session | delete one file |
| GET/POST | `/api/sites` | session | list / claim a subdomain |
| DELETE | `/api/sites/:subdomain` | session | release a subdomain |
| GET/POST | `/api/keys` | session | list / mint API keys |
| DELETE | `/api/keys/:id` | session | revoke a key |
| GET | `/api/export` | session | GDPR data export (JSON download) |
| DELETE | `/api/account` | session | GDPR erasure |

"session" means a cookie, a `Authorization: Bearer` token, or an
`X-API-Key` header. Key-authenticated callers cannot mint or revoke keys.

### 8.3 Deploy it

**Step 1 — install**

```bash
cd worker
npm install
npx wrangler login
```

**Step 2 — create the D1 database**

```bash
npx wrangler d1 create metax-db
```

Copy the `database_id` from the output into `wrangler.toml`, replacing
`REPLACE_WITH_YOUR_D1_DATABASE_ID`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "metax-db"
database_id = "the-uuid-you-just-got"
```

**Step 3 — apply the schema**

```bash
npm run db:init          # remote (production)
npm run db:init:local    # local, for wrangler dev
```

`schema.sql` uses `CREATE TABLE IF NOT EXISTS` throughout, so re-running
it is safe.

**Step 4 — create the R2 bucket**

```bash
npx wrangler r2 bucket create metax-uploads
```

The binding is already in `wrangler.toml`.

**Step 5 — set the secrets**

Secrets are encrypted and never appear in `wrangler.toml`. Set at minimum
`JWT_SECRET`:

```bash
# Required: signs session tokens. Generate something long and random.
openssl rand -base64 48 | npx wrangler secret put JWT_SECRET

# Google OAuth (Phase 8.5)
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET

# GitHub OAuth (Phase 8.6)
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET

# Binance Pay (Phase 11.4) — only if you enable payments
npx wrangler secret put BINANCE_API_KEY
npx wrangler secret put BINANCE_API_SECRET
```

Providers are independent. Configure only Google and the GitHub button
returns a clear `501` explaining which secrets are missing, rather than
failing obscurely.

**Step 6 — test locally**

```bash
npm test          # 67 unit tests, no network needed
npm run dev       # wrangler dev on http://localhost:8787
```

```bash
curl -s http://localhost:8787/api/health | jq
```

`bindings` in the response tells you what is configured:

```json
{
  "ok": true,
  "service": "metax-api",
  "bindings": { "db": true, "bucket": true, "jwt": true,
                "google": false, "github": false, "binance": false }
}
```

To point the local library at the local Worker, open the site and run:

```js
localStorage.setItem('omega_api_base', 'http://localhost:8787');
```

**Step 7 — first deploy**

```bash
npm run deploy
```

`routes` in `wrangler.toml` is commented out on purpose — a custom domain
cannot be attached to a Worker that does not exist yet. The first deploy
publishes to `metax-api.<subdomain>.workers.dev`.

**Step 8 — attach the custom domain**

Uncomment the routes block:

```toml
routes = [
  { pattern = "api.metax.academy", custom_domain = true },
  { pattern = "*.metax.academy/*", zone_name = "metax.academy" }
]
```

Then redeploy:

```bash
npm run deploy
```

Cloudflare creates the DNS record and issues the certificate. The second
route is the wildcard used by [Phase 9](#phase-9--saas-subdomains); omit
it if you do not want tenant pages.

**Step 9 — verify**

```bash
curl -s https://api.metax.academy/api/health | jq

# CORS preflight from the site's origin
curl -si -X OPTIONS https://api.metax.academy/api/auth/me \
  -H "Origin: https://books.metax.academy" \
  -H "Access-Control-Request-Method: GET" | grep -i access-control
```

You should see `access-control-allow-origin: https://books.metax.academy`
and `access-control-allow-credentials: true`. A `*` would be a bug — the
spec forbids wildcards with credentials, and the session is a cookie.

**Step 10 — watch it**

```bash
npm run tail
```

### 8.4 Why cross-host auth needs care

The site is `books.metax.academy`; the API is `api.metax.academy`.
Different hosts, so every API call is cross-site. Two consequences the
code already handles:

1. **The cookie** must be `SameSite=None; Secure; Domain=.metax.academy`.
   A default `SameSite=Lax` cookie is not sent on cross-site fetches, so
   the reader would appear signed out on every request.
2. **CORS cannot use `*`.** With `credentials: 'include'` the browser
   rejects a wildcard origin. `auth.js` echoes the caller's origin only
   when it appears in `ALLOWED_ORIGINS`.

If you serve the site from another hostname, add it to `ALLOWED_ORIGINS`
in `wrangler.toml` or sign-in will fail with a CORS error.

### 8.5 Google OAuth app

1. [Google Cloud Console](https://console.cloud.google.com/) → create or
   pick a project
2. **APIs & Services** → **OAuth consent screen**
   - User type: External
   - App name, support email, developer email
   - Scopes: `openid`, `email`, `profile`
   - While in *Testing*, add your own address under **Test users**, or
     nobody else can sign in. **Publish app** when ready.
3. **Credentials** → **Create credentials** → **OAuth client ID**
   - Type: **Web application**
   - Authorized JavaScript origins: `https://books.metax.academy`
   - Authorized redirect URI — must match **exactly**:

     ```
     https://api.metax.academy/api/auth/google/callback
     ```

4. Copy the client id and secret into the secrets from Step 5.

A trailing slash, `http` instead of `https`, or the wrong host produces
`redirect_uri_mismatch`.

### 8.6 GitHub OAuth app

1. GitHub → **Settings** → **Developer settings** →
   **OAuth Apps** → **New OAuth App**
2. Fields:

   ```
   Application name:      Meta-Ω Library
   Homepage URL:          https://books.metax.academy
   Authorization callback URL:
                          https://api.metax.academy/api/auth/github/callback
   ```

3. **Generate a new client secret**, copy both values into the secrets.

Two GitHub quirks the Worker already handles: the API requires a
`User-Agent` header on every request, and users with a private email need
a second call to `/user/emails` to find the primary verified address.

### 8.7 Where the trust boundary sits

This matters more than any single setting. Unlocks are granted three
ways, and they are **not** equally trustworthy:

| Unlock | Written by | Why |
|---|---|---|
| `quiz` | accepted from the client | The quiz runs in the browser by design. A determined reader can forge a pass — that is an accepted trade-off, not an oversight. |
| `affiliate` | server only | Granted from rows the Worker counted itself in `referrals`, deduplicated per visitor. |
| `purchase` | server only | Written **exclusively** by the signature-verified Binance webhook. `/api/binance-pay` records a *pending* order and grants nothing. |

`sync.js` drops any client-supplied entitlement whose mode is not `quiz`.
If you loosen that, the payment gate becomes decorative.

---

## Phase 9 — SaaS subdomains

Lets a signed-in reader publish their uploaded Markdown at
`<name>.metax.academy`.

### 9.1 Wildcard DNS

Zone → **DNS** → **Add record**

```
Type:    A
Name:    *
IPv4:    192.0.2.0
Proxy:   Proxied (orange cloud)
TTL:     Auto
```

`192.0.2.0` is a documentation-only address from RFC 5737 that routes
nowhere. That is deliberate: the record exists so the proxy has something
to attach to, and the Worker route intercepts the request before the
origin is ever consulted. **The record must be proxied** — grey-clouded,
visitors get a connection timeout.

### 9.2 Wildcard Worker route

Already in `wrangler.toml` from Step 8:

```toml
{ pattern = "*.metax.academy/*", zone_name = "metax.academy" }
```

More specific routes win, so `api.metax.academy` and
`books.metax.academy` keep working. `RESERVED_SUBDOMAINS` in
`wrangler.toml` additionally prevents readers claiming `api`, `books`,
`www`, `mail`, `admin` and similar.

### 9.3 Provisioning is instant

Claiming a subdomain inserts one row in `sites`. No DNS API call, no
certificate request, no propagation wait:

```
POST /api/sites  { "subdomain": "my-notes", "name": "My notes" }
  → 201  { "site": { "subdomain": "my-notes",
                     "url": "https://my-notes.metax.academy" } }
```

The wildcard record and the wildcard certificate already cover the name,
so the page is live on the next request.

### 9.4 Reader-controlled domains (optional, later)

If a reader wants `notes.theirdomain.com`, use **Cloudflare for SaaS**:

1. Zone → **SSL/TLS** → **Custom Hostnames**
2. Set a fallback origin:

   ```
   AAAA  service.metax.academy  100::  (proxied)
   ```

   `100::` is the IPv6 discard prefix — same trick as `192.0.2.0`.
3. Add each custom hostname; the reader adds a CNAME to
   `service.metax.academy`.

100 custom hostnames are included free, then it is per-hostname per
month.

---

## Phase 10 — Monitoring

### 10.1 Worker metrics

**Workers & Pages** → `metax-api` → **Metrics**: requests, errors,
CPU time, subrequests. Watch **CPU time** — the free plan allows 10 ms
per invocation, and the OAuth callback (two upstream calls plus a D1
write) is the heaviest path.

### 10.2 Logs

```bash
cd worker && npm run tail
```

`[observability]` is enabled in `wrangler.toml`, so logs are also
retained in the dashboard under **Logs**.

### 10.3 D1 and R2

- **Workers & Pages** → **D1** → `metax-db`: rows read/written, storage.
  Query directly from the **Console** tab.
- **R2** → `metax-uploads`: object count, storage, Class A/B operations.

### 10.4 Analytics

Zone → **Analytics & Logs** → **Traffic** for requests, bandwidth, cached
percentage and threats. **Web Analytics** adds privacy-preserving
page-view data without a cookie banner.

### 10.5 Health checks

Free-plan alternative to Cloudflare's paid Health Checks: point any
uptime monitor (UptimeRobot, Better Stack, Healthchecks.io) at

```
https://books.metax.academy/          expect 200
https://api.metax.academy/api/health  expect 200, body contains "ok":true
```

Check every 5 minutes. The health endpoint touches no database, so it
stays cheap.

---

## Phase 11 — Additional features

### 11.1 API keys

Implemented in `src/lib/apikeys.js`. Only a SHA-256 hash is stored, plus
a short prefix for display:

```bash
curl -X POST https://api.metax.academy/api/keys \
  -H "Content-Type: application/json" \
  -b "metax_session=<token>" \
  -d '{"name":"my-script"}'
```

The plaintext key appears in that response and nowhere else. Use it as:

```bash
curl https://api.metax.academy/api/entitlements -H "X-API-Key: mx_live_…"
```

Limits: 10 active keys per reader; keys cannot mint or revoke other keys.

### 11.2 Upload validation

`src/lib/uploads.js` enforces:

- 10 MB per file, 500 files per reader
- extensions `.md`, `.markdown`, `.txt`
- content types `text/markdown`, `text/plain`, `text/x-markdown`
- filenames sanitised but Arabic characters preserved
- R2 key namespaced per reader: `markdown/<userId>/<id>-<filename>`
- ownership checked on read and delete

### 11.3 D1 backups

```bash
cd worker
npm run db:backup        # → backup-YYYY-MM-DD.sql
```

Run it before every schema change. To restore:

```bash
npx wrangler d1 execute metax-db --remote --file=backup-2026-08-13.sql
```

Time Travel gives point-in-time restore for the last 30 days without any
setup:

```bash
npx wrangler d1 time-travel info metax-db
npx wrangler d1 time-travel restore metax-db --timestamp=2026-08-13T03:00:00Z
```

### 11.4 Binance Pay

Set `BINANCE_API_KEY` and `BINANCE_API_SECRET`, then configure the
webhook URL in the Binance merchant dashboard:

```
https://api.metax.academy/api/binance-webhook
```

The flow:

1. `POST /api/binance-pay` creates the order at Binance and inserts a
   **pending** row in `orders`. No unlock.
2. The reader pays.
3. Binance calls the webhook. `handleBinanceWebhook` recomputes the
   HMAC-SHA512 signature over `timestamp\nnonce\nbody\n` and rejects any
   mismatch **before touching the database**.
4. On `PAY_SUCCESS` the order flips to `paid` and the purchase
   entitlement is written.

Binance expects `{"returnCode":"SUCCESS","returnMessage":null}` back, or
it retries.

### 11.5 GDPR export

`GET /api/export` returns every stored row as one JSON attachment:
profile, entitlements, snapshots, files, sites, orders, key metadata
(never the hashes) and referrals. Reachable from the account panel under
**Your data**.

### 11.6 GDPR deletion

`DELETE /api/account` with body `{"confirm":"DELETE"}`. It deletes R2
objects first, then the D1 rows in a single `batch()`. Orders are kept
but unlinked (`user_id = 'deleted'`) because payment records may be
needed for accounting — personal identifiers go, the receipt stays.

### 11.7 Markdown rendering

`src/lib/subdomains.js` exports `markdownToHtml`. It escapes first and
then applies block rules, so untrusted input cannot become markup, and
`safeUrl()` rejects `javascript:` and `data:` links. Arabic text is
detected by `[\u0600-\u06FF]` and rendered `dir="rtl" lang="ar"` with
Cairo at `line-height: 2.05`. 25 of the 67 unit tests cover exactly this.

### 11.8 Scheduled cleanup

`[triggers] crons = ["0 3 * * *"]` runs `scheduled()` daily at 03:00 UTC:

- unacknowledged `user_data` snapshots older than 30 days
- R2 objects whose owner no longer exists (blob first, then row)
- `oauth_states` older than an hour (they are single-use)
- `pending` orders older than 24 hours → `expired`

Test it without waiting:

```bash
npx wrangler dev --test-scheduled
curl "http://localhost:8787/__scheduled?cron=0+3+*+*+*"
```

---

## Phase 11.5 — The Content Studio (CMS)

Optional. Adds a role-based editor at `/admin.html` for course series,
books, Markdown chapters and standalone pages. Requires Phase 8 (Worker +
D1) to be working first.

Full operational documentation lives in
[`ADMIN-GUIDE.md`](ADMIN-GUIDE.md) and [`PAGES-GUIDE.md`](PAGES-GUIDE.md);
this phase covers only the infrastructure steps.

### 11.5.1 Apply the admin schema

`admin-schema.sql` is additive — it creates `admin_users` and six `cms_*`
tables and modifies nothing the reader side uses. Safe to run on a live
database.

```bash
cd worker

# Parse-check locally first.
npx wrangler d1 execute metax-db --file=admin-schema.sql --local

# Then the real database.
npx wrangler d1 execute metax-db --file=admin-schema.sql --remote

# Verify
npx wrangler d1 execute metax-db --remote --command \
  "SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE 'cms_%' OR name='admin_users') ORDER BY name;"
```

Expect seven rows: `admin_users`, `cms_audit`, `cms_books`, `cms_chapters`,
`cms_pages`, `cms_revisions`, `cms_series`.

### 11.5.2 Set the seed credentials

```bash
npx wrangler secret put ADMIN_DEFAULT_PASS
```

Set as a **secret**, not a var, so it never enters git. Optionally set the
username and email in `wrangler.toml` under `[vars]`:

```toml
ADMIN_DEFAULT_USER  = "admin"
ADMIN_DEFAULT_EMAIL = "you@example.com"
```

With no secret set, the account seeds as `admin` / `ChangeMe!2026`. Either
way the row carries `must_change_password = 1`, and until it is changed
every admin route returns 403 — so a published default cannot be left in
service even if someone ignores the prompt.

The account is created lazily on the first `/api/admin/login` or
`/api/admin/me` request, not at deploy time.

### 11.5.3 Deploy and sign in

```bash
npx wrangler deploy
```

Open `https://books.metax.academy/admin.html`, sign in, and set a real
password when prompted (12+ chars, 3 of 4 character classes).

### 11.5.4 Confirm the Pages side

The studio ships in the same Pages deployment as the public site, so
`_headers` and `robots.txt` carry the hardening:

```bash
curl -sI https://books.metax.academy/admin.html | grep -i -E 'robots|frame|cache'
# expect: x-robots-tag: noindex, nofollow, noarchive, nosnippet
#         x-frame-options: DENY
#         cache-control: no-store, max-age=0
```

These keep the studio out of search results and out of frames. They are
**not** access control — that is the Worker's authentication. If either
header is missing, redeploy Pages so the updated `_headers` is picked up.

### 11.5.5 Import existing content

The books already in `content/` predate the CMS, so the studio starts
empty. Import them once, from **Publish → Import** in the studio, or via
`POST /api/admin/import`. With `overwrite: false` (the default) a re-run
skips what already exists, so the operation is repeatable.

### 11.5.6 Budget impact

The CMS is staff-only and adds negligible load: a working session is a few
hundred requests. The one to watch is **preview**, which is debounced at
450 ms and re-renders server-side while an editor types — a long editing
session can be a few thousand requests. Still small against the 100 k/day
free tier (Phase 12), but it is the CMS's largest single consumer.

D1 row writes matter more than requests: each chapter save also writes a
revision row, pruned to 20 per chapter.

---

## Phase 12 — Free-tier limits

| Service | Free allowance | Notes |
|---|---|---|
| Workers | 100,000 requests/day | 10 ms CPU per invocation |
| Workers KV | 100,000 reads, 1,000 writes/day | not used here |
| D1 | 5 GB storage; 5 M rows read, 100 k written/day | 10 databases |
| R2 | 10 GB storage; 1 M Class A, 10 M Class B ops/month | **no egress fees** |
| Pages | unlimited requests and bandwidth | 500 builds/month |
| Email Routing | unlimited inbound forwarding | outbound needs Paid |
| Custom hostnames | 100 | then per-hostname pricing |
| Zero Trust | 50 users | |
| DNS, SSL, CDN, DDoS | unlimited | |
| Rate limiting rules | 1 | more on paid plans |

Realistically: Pages bandwidth is unlimited and R2 has no egress charge,
so the ceiling you will meet first is **100,000 Worker requests/day**.
Since the library reads books from Pages (not the Worker), only sign-in,
sync and uploads consume that budget. A few thousand daily readers fit
comfortably.

Workers Paid is $5/month for 10 million requests, 30 s CPU, and outbound
email.

---

## Phase 13 — Maintenance

### 13.1 Routine

| When | Task |
|---|---|
| Weekly | Skim Security Events for false positives |
| Weekly | Check Worker error rate in Metrics |
| Monthly | `npm run db:backup` |
| Monthly | `npm outdated` in `worker/`, update wrangler |
| Monthly | Review R2 storage and D1 row counts |
| Quarterly | Rotate `JWT_SECRET` (invalidates all sessions) |
| Quarterly | Re-read the DMARC reports |
| Quarterly | Confirm AdSense still reports no crawler errors |
| Monthly | CMS: download an export as a backup (**Publish → Export**) |
| Monthly | CMS: review staff accounts; suspend anyone who has left |
| Monthly | CMS: skim the audit log for unexpected activity |
| Monthly | CMS: sync studio edits into git (`pull-content.mjs` + `build-books.mjs`) |

### 13.2 Emergencies

| Symptom | First thing to try |
|---|---|
| Site down, Pages healthy | Zone → **Overview** → check for a paused zone |
| Under attack | **Security Level** → *I'm Under Attack* |
| Worker throwing 500s | `npm run tail`; roll back in **Deployments** |
| Bad deploy | Worker/Pages → **Deployments** → **Rollback** |
| D1 corrupted | `wrangler d1 time-travel restore` (§11.3) |
| Sign-in broken | Check `ALLOWED_ORIGINS` and the OAuth redirect URIs |
| Everyone signed out | `JWT_SECRET` changed — expected after rotation |
| Ads not showing | Rocket Loader back on? CSP? publisher id mismatch? |
| Mail not arriving | Destination address still verified? |
| Certificate error on a tenant | Wildcard DNS record still proxied? |
| Locked out of the studio | Wait 15 min for the lockout, or clear `failed_attempts` / `locked_until` in D1 |
| No admin account left | Delete the row and let `ADMIN_DEFAULT_PASS` re-seed it (`ADMIN-GUIDE.md` § 12) |
| Bad content published | Set status → `draft` — instant and reversible; do not delete |
| Wrong chapter edit saved | Restore from **History** in the chapter editor (20 revisions kept) |

Rolling back a Worker:

```bash
npx wrangler deployments list
npx wrangler rollback --message "reverting bad deploy"
```

---

## Phase 14 — DNS summary

The complete zone once every phase is applied.

| Type | Name | Content | Proxy | Purpose |
|---|---|---|---|---|
| CNAME | `books` | `<project>.pages.dev` | Proxied | the library (Pages) |
| CNAME | `api` | added by Wrangler | Proxied | the Worker API |
| A | `@` | `192.0.2.0` | Proxied | apex, for the redirect rule |
| CNAME | `www` | `books.metax.academy` | Proxied | www alias |

> The Content Studio needs **no DNS of its own** — it is a file in the
> Pages deployment (`books.metax.academy/admin.html`) that calls the
> existing `api.` hostname.
| A | `*` | `192.0.2.0` | Proxied | wildcard tenant pages |
| MX | `@` | `route1.mx.cloudflare.net` (12) | — | Email Routing |
| MX | `@` | `route2.mx.cloudflare.net` (47) | — | Email Routing |
| MX | `@` | `route3.mx.cloudflare.net` (92) | — | Email Routing |
| TXT | `@` | `v=spf1 include:_spf.mx.cloudflare.net ~all` | — | SPF |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:info@metax.academy` | — | DMARC |
| AAAA | `service` | `100::` | Proxied | SaaS fallback origin (optional) |

Two rules to remember:

- **Every `A`/`CNAME`/`AAAA` above must be proxied.** The placeholder
  addresses route nowhere; only the proxy makes them work.
- **`MX` and `TXT` are never proxied.** Cloudflare will not let you.

---

## Deployment checklist

**Domain and DNS**
- [ ] Nameservers changed at OVH, zone shows **Active**
- [ ] `dig @8.8.8.8 NS metax.academy` returns Cloudflare
- [ ] Records from [Phase 14](#phase-14--dns-summary) created

**Email**
- [ ] Email Routing enabled, MX + SPF added
- [ ] Destination address **verified**
- [ ] `info@metax.academy` routing rule created
- [ ] Catch-all enabled
- [ ] DMARC at `p=none`, calendar reminder to tighten

**SSL/TLS**
- [ ] Full (strict)
- [ ] Always Use HTTPS
- [ ] Minimum TLS 1.2, TLS 1.3 on
- [ ] HSTS on, `preload` deliberately off

**AdSense**
- [ ] **Rocket Loader OFF**
- [ ] **Bot Fight Mode OFF**
- [ ] Publisher id replaced in `index.html`, `library.html`, `ads.txt`
- [ ] `curl https://books.metax.academy/ads.txt` returns `text/plain`
- [ ] Ad units added with `data-ad-slot`

**Performance**
- [ ] Auto Minify, Brotli, Early Hints on
- [ ] Browser Cache TTL ≥ 4 hours
- [ ] Cache rule for static assets
- [ ] Cache **bypass** rule for `api.metax.academy`
- [ ] Polish + WebP on

**Security**
- [ ] WAF managed ruleset deployed
- [ ] `/api/*` rate limit rule
- [ ] `_headers` deployed (verify with `curl -I`)

**Pages**
- [ ] Project connected, `books.metax.academy` attached
- [ ] `_redirects` working (`/read` → library)
- [ ] Apex redirect rule

**Worker**
- [ ] `npm install` in `worker/`
- [ ] D1 created, `database_id` in `wrangler.toml`
- [ ] `npm run db:init`
- [ ] R2 bucket created
- [ ] `JWT_SECRET` set
- [ ] Google OAuth app + secrets
- [ ] GitHub OAuth app + secrets
- [ ] `npm test` → 151 passing
- [ ] First deploy to `workers.dev`
- [ ] Routes uncommented, redeployed
- [ ] `curl https://api.metax.academy/api/health` → `"ok":true`
- [ ] CORS preflight echoes the site origin, not `*`
- [ ] Sign-in works end to end from the live site
- [ ] Unlock on one device appears on another

**SaaS subdomains**
- [ ] Wildcard `A * → 192.0.2.0`, **proxied**
- [ ] Wildcard Worker route active
- [ ] Test subdomain created and loads

**Content Studio** (optional — Phase 11.5)
- [ ] `admin-schema.sql` applied; seven tables present
- [ ] `ADMIN_DEFAULT_PASS` set as a secret
- [ ] `/admin.html` loads and the seed account signs in
- [ ] **Default password changed** — the forced-change screen completed
- [ ] `curl -I /admin.html` shows `x-robots-tag` and `x-frame-options: DENY`
- [ ] Existing `content/` imported (**Publish → Import**)
- [ ] A test page published and reachable at `/p/<slug>`
- [ ] `node tools/pull-content.mjs --dry-run` round-trips cleanly
- [ ] An export downloaded and stored as the first backup

**Monitoring**
- [ ] Uptime monitor on both health URLs
- [ ] First `npm run db:backup` taken

---

## Troubleshooting

**`redirect_uri_mismatch` on sign-in**
The URI in the provider console must match byte for byte:
`https://api.metax.academy/api/auth/google/callback`. No trailing slash.

**Sign-in appears to work, then the reader is signed out**
The session cookie is being dropped. Confirm the API is on
`api.metax.academy` (not `*.workers.dev`, which cannot set a
`.metax.academy` cookie) and that `APEX_DOMAIN` is `metax.academy`.

**CORS error in the console**
Add the site's exact origin — scheme included — to `ALLOWED_ORIGINS` in
`wrangler.toml` and redeploy. If the response shows
`Access-Control-Allow-Origin: *`, credentials will be refused.

**`/api/rate` returns 502**
All three Binance hosts failed. `api.binance.com` answers **HTTP 451** in
several regions; `data-api.binance.vision` is tried first for that
reason. Check `lastStatus` in the response body.

**Ads render blank with a CSP error**
The AdSense domains are missing from `script-src`/`frame-src`. Compare
against `_headers` in this repository.

**Tenant subdomain times out**
The wildcard DNS record is grey-clouded. It must be proxied.

**`D1_ERROR: no such table`**
`npm run db:init` was not run against the remote database. `db:init:local`
only touches the local dev copy.

---

## Reference

- [Workers](https://developers.cloudflare.com/workers/) ·
  [D1](https://developers.cloudflare.com/d1/) ·
  [R2](https://developers.cloudflare.com/r2/) ·
  [Pages](https://developers.cloudflare.com/pages/)
- [Email Routing](https://developers.cloudflare.com/email-routing/) ·
  [Cloudflare for SaaS](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/)
- [Wrangler commands](https://developers.cloudflare.com/workers/wrangler/commands/)
- [AdSense policies](https://support.google.com/adsense/answer/48182) ·
  [ads.txt spec](https://iabtechlab.com/ads-txt/)
- [Binance Pay API](https://developer.binance.com/docs/binance-pay/introduction)
- [OWASP password storage cheat sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
  — the source of the 210 000 PBKDF2 iterations used by the CMS

### Project documentation

- [`README.md`](README.md) — architecture and content workflow
- [`ADMIN-GUIDE.md`](ADMIN-GUIDE.md) — Content Studio: install, auth, CRUD, API
- [`PAGES-GUIDE.md`](PAGES-GUIDE.md) — managing pages and routing them
- [`worker/README.md`](worker/README.md) — backend internals and trust boundary
