# metax-api — Cloudflare Worker backend

The optional cloud half of the Meta-Ω library. The static site at
`books.metax.academy` works completely without it; this Worker adds
accounts, cross-device unlocks, file uploads, payments and reader-published
subdomains.

Full deployment walkthrough: [`../CLOUDFLARE-SETUP.md`](../CLOUDFLARE-SETUP.md).

---

## Layout

```
worker/
├── wrangler.toml       bindings, vars, cron, routes
├── package.json        scripts; wrangler is the only dependency
├── schema.sql          10 reader tables, all IF NOT EXISTS
├── admin-schema.sql    7 CMS/staff tables + 11 indexes, additive
├── test/run.mjs        151 unit tests, plain Node, no framework
└── src/
    ├── index.js        router, hostname dispatch, scheduled()
    └── lib/
        ├── auth.js         JWT HS256 via WebCrypto, CORS, cookies, getUser
        ├── auth-routes.js  Google + GitHub OAuth, /me, /logout
        ├── sync.js         snapshot sync, entitlements, referrals
        ├── binance.js      rate proxy, Pay order, signed webhook
        ├── uploads.js      Markdown → R2 with validation
        ├── subdomains.js   tenant provisioning + Markdown → HTML
        ├── gdpr.js         data export, account erasure
        ├── apikeys.js      key create / list / revoke
        ├── admin-auth.js     staff identity: PBKDF2, roles, lockout, audit
        └── admin-content.js  CMS CRUD, revisions, public read, export/import
```

Nothing from npm ships to the edge. JWT signing, HMAC-SHA512 and SHA-256
all use WebCrypto, which the runtime provides.

## Quick start

```bash
npm install
npx wrangler login

npx wrangler d1 create metax-db      # paste database_id into wrangler.toml
npm run db:init                      # apply schema (remote)
npx wrangler r2 bucket create metax-uploads

openssl rand -base64 48 | npx wrangler secret put JWT_SECRET

npm test                             # 67 checks, offline
npm run dev                          # http://localhost:8787
npm run deploy
```

`routes` in `wrangler.toml` is commented out deliberately: a custom domain
cannot be attached to a Worker that does not exist yet. Deploy once, then
uncomment and deploy again.

## Scripts

| Command | Does |
|---|---|
| `npm run dev` | `wrangler dev` with local D1 and R2 |
| `npm test` | unit tests (Markdown escaping, JWT, CORS, cookies, validation) |
| `npm run deploy` | publish |
| `npm run tail` | stream production logs |
| `npm run db:init` | apply `schema.sql` to the remote database |
| `npm run db:init:local` | apply it to the local dev database |
| `npm run db:backup` | dump to `backup-YYYY-MM-DD.sql` |

## Bindings and configuration

| Binding | Type | Name |
|---|---|---|
| `DB` | D1 | `metax-db` |
| `BUCKET` | R2 | `metax-uploads` |

Vars live in `wrangler.toml`; secrets are set with `wrangler secret put`
and never committed.

| Secret | Needed for |
|---|---|
| `JWT_SECRET` | sessions, reader **and** staff — **required** |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Google sign-in |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | GitHub sign-in |
| `BINANCE_API_KEY` / `BINANCE_API_SECRET` | Binance Pay |
| `ADMIN_DEFAULT_PASS` | the seeded CMS account (defaults to `ChangeMe!2026` if unset) |

Providers are independent. An unconfigured provider returns `501` naming
the missing secrets rather than failing obscurely. `GET /api/health`
reports which bindings and providers are live.

## Two things worth knowing before changing code

**1. The session is cross-site.** The site is `books.metax.academy`, the
API is `api.metax.academy`. So the cookie must be
`SameSite=None; Secure; Domain=.metax.academy`, and CORS must echo the
caller's origin — the spec forbids `Access-Control-Allow-Origin: *`
alongside `credentials: 'include'`. `ALLOWED_ORIGINS` is the allow-list.

**2. Not all unlocks are equally trusted.**

| Mode | Written by | Rationale |
|---|---|---|
| `quiz` | accepted from the client | the quiz runs in the browser by design; forgeable, and knowingly so |
| `affiliate` | server only | counted from `referrals` rows, deduplicated per visitor |
| `purchase` | server only | written **exclusively** by the signature-verified webhook |

`sync.js` discards any client-supplied entitlement that is not `quiz`.
Relaxing that check makes the payment gate decorative.

**3. There are two separate identities.** Readers live in `users` and
carry the `metax_session` cookie; CMS staff live in `admin_users` and
carry `metax_admin`. `routeAdmin()` is dispatched **before** the reader
routes and never touches `getUser()`.

They are separate tables rather than a `role` column on `users` because
reader accounts arrive via OAuth and have no password to verify, staff
must be able to sign in before any OAuth app exists, and a compromised
reader account cannot be escalated to staff if the column simply is not
there. `schema.sql` is deliberately left without a `role` column.

`getAdmin()` re-reads the staff row on every request, so a demotion or
suspension takes effect on the user's next call rather than when their
token happens to expire.

## Routes

See the table in
[`../CLOUDFLARE-SETUP.md` § Phase 8.2](../CLOUDFLARE-SETUP.md#82-api-routes).
`index.js` dispatches on the `Host` header: `api.` serves JSON, `books.`
and the apex redirect to the site, anything else under the apex is treated
as a tenant subdomain and served by `subdomains.js`.

### CMS routes

28 authenticated routes under `/api/admin/*` and 4 public ones under
`/api/content/*`. Full table with per-route permission gates:
[`../ADMIN-GUIDE.md` § 16](../ADMIN-GUIDE.md#16-api-reference).

Every `/api/admin/*` route passes through `requireAdmin(admin, cors, action)`,
which checks three things in order: a valid session, then the
`must_change_password` gate, then whether the role permits the action.
The gate returns 403 `{ code: 'must_change_password' }` on every route
except `/api/admin/password`, so the seeded default credentials cannot be
left in use — including by a client that skips the UI and calls the API
directly.

Passwords are PBKDF2-HMAC-SHA256, 210 000 iterations, stored as
`pbkdf2$<iterations>$<salt>$<key>` so the work factor can be raised later
without invalidating existing hashes. PBKDF2 rather than bcrypt/argon2
because it is the only KDF WebCrypto offers — the alternative is shipping
WASM to the edge.

The public `/api/content/*` routes filter on `status = 'published'` in SQL,
so drafts cannot leak through any route. `/api/content/library` returns
exactly the `window.LIBRARY` shape emitted by `tools/build-books.mjs`, so
the frontend can consume either source without reshaping.

### Why the CMS exports instead of committing

A Worker has no filesystem and no child processes, so it cannot run
`tools/build-books.mjs`. `/api/admin/export` therefore emits the whole
corpus as `{ files: { path: contents } }` — the exact tree the builder
expects — and `tools/pull-content.mjs` writes it to disk for a developer
to build and commit. See [`../ADMIN-GUIDE.md` § 11](../ADMIN-GUIDE.md#11-publishing-to-the-live-site).

## Scheduled cleanup

`crons = ["0 3 * * *"]` — daily at 03:00 UTC:

- unacknowledged snapshots older than 30 days
- R2 objects with no surviving owner (blob deleted before the row, so a
  partial failure leaves a recoverable row rather than an orphan blob)
- `oauth_states` older than an hour (single-use CSRF tokens)
- `pending` orders older than 24 hours → `expired`
- expired staff lockouts lifted; `cms_audit` rows older than 180 days pruned

The CMS cleanup is wrapped in its own `try/catch`: on a database where
`admin-schema.sql` has not been applied, those tables do not exist, and a
throw would abort the reader-side cleanup that runs after it.

```bash
npx wrangler dev --test-scheduled
curl "http://localhost:8787/__scheduled?cron=0+3+*+*+*"
```

## Local development against the real site

Open `books.metax.academy` (or a local copy) and point the frontend at
your dev Worker:

```js
localStorage.setItem('omega_api_base', 'http://localhost:8787');
// remove it to go back to production
localStorage.removeItem('omega_api_base');
```

`[env.dev.vars]` in `wrangler.toml` already relaxes the origin allow-list
and cookie flags for `localhost`.
