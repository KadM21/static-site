-- ===================================================================
-- D1 schema — admin / editorial CMS for metax.academy
--
-- This file is ADDITIVE to schema.sql. Apply it after that one:
--   npx wrangler d1 execute metax-db --file=admin-schema.sql --remote
-- Safe to re-run: every statement is IF NOT EXISTS.
--
-- Why a separate identity table (admin_users) instead of a `role`
-- column on `users`?
--   * `users` rows are created by OAuth and have no password. Staff
--     sign in with a username + password that must work before any
--     OAuth app is configured (day-one bootstrap).
--   * Keeping the two apart means a compromised reader account can
--     never be escalated into an editor by flipping one integer, and
--     the reader API never has to think about roles.
--   * An admin MAY be linked to a `users` row via linked_user_id if
--     the same person also reads the library, but nothing requires it.
-- ===================================================================

-- ------------------------------------------------------------------
-- admin_users — staff identities (username + password)
--
-- password_hash is PBKDF2-SHA256, stored as:
--   pbkdf2$<iterations>$<base64url salt>$<base64url derived key>
-- WebCrypto has no bcrypt/argon2, and PBKDF2 is the only password KDF
-- exposed to Workers. 210 000 iterations is the OWASP 2023 figure for
-- PBKDF2-HMAC-SHA256.
--
-- role:
--   'admin'  — everything, including managing other admins
--   'editor' — content CRUD only; cannot create/delete/suspend staff
--
-- must_change_password: 1 blocks EVERY admin route except
-- /api/admin/password, so the seeded default credentials cannot be
-- left in place while the account is usable.
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS admin_users (
  id                   TEXT PRIMARY KEY,
  username             TEXT UNIQUE NOT NULL,
  email                TEXT,
  name                 TEXT,
  password_hash        TEXT NOT NULL,
  role                 TEXT NOT NULL DEFAULT 'editor',   -- 'admin' | 'editor'
  must_change_password INTEGER NOT NULL DEFAULT 1,
  active               INTEGER NOT NULL DEFAULT 1,
  failed_attempts      INTEGER NOT NULL DEFAULT 0,
  locked_until         TEXT,                             -- ISO date; brute-force cooloff
  linked_user_id       TEXT,                             -- optional users.id
  created_at           TEXT DEFAULT CURRENT_TIMESTAMP,
  created_by           TEXT,
  password_changed_at  TEXT,
  last_login           TEXT
);

-- ------------------------------------------------------------------
-- cms_series — an editable course/book series
--
-- Mirrors content/<slug>/series.json. `books` in that file becomes
-- rows in cms_books; everything else maps to a column here, with
-- access_strategy kept as raw JSON because its shape is a union
-- (free | quiz | affiliate | purchase) that the reader already parses.
--
-- status: 'draft' rows are invisible to the public API.
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cms_series (
  id              TEXT PRIMARY KEY,
  slug            TEXT UNIQUE NOT NULL,
  code            TEXT,                                  -- e.g. 'Ω'
  title           TEXT NOT NULL,
  title_en        TEXT,
  title_fr        TEXT,
  subtitle        TEXT,
  subtitle_en     TEXT,
  subtitle_fr     TEXT,
  language        TEXT DEFAULT 'ar',
  direction       TEXT DEFAULT 'rtl',                    -- 'rtl' | 'ltr'
  publisher       TEXT,
  verified        TEXT,
  access_strategy TEXT,                                  -- JSON array
  status          TEXT NOT NULL DEFAULT 'draft',         -- 'draft' | 'published'
  position        INTEGER DEFAULT 0,
  created_at      TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at      TEXT DEFAULT CURRENT_TIMESTAMP,
  created_by      TEXT,
  updated_by      TEXT
);

-- ------------------------------------------------------------------
-- cms_books — a book inside a series
--
-- `dir_name` is the folder the static builder expects (book-01…), so
-- an export can round-trip into content/ without renaming anything.
-- ON DELETE CASCADE: deleting a series must not leave orphan books,
-- and D1 enforces foreign keys.
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cms_books (
  id         TEXT PRIMARY KEY,
  series_id  TEXT NOT NULL,
  dir_name   TEXT NOT NULL,                              -- 'book-01'
  number     INTEGER NOT NULL DEFAULT 1,
  slug       TEXT,
  title      TEXT,
  title_en   TEXT,
  title_fr   TEXT,
  subtitle   TEXT,
  summary    TEXT,
  track      TEXT,
  hours      REAL DEFAULT 0,
  status     TEXT NOT NULL DEFAULT 'draft',              -- 'draft' | 'published'
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  created_by TEXT,
  updated_by TEXT,
  UNIQUE (series_id, dir_name),
  FOREIGN KEY (series_id) REFERENCES cms_series(id) ON DELETE CASCADE
);

-- ------------------------------------------------------------------
-- cms_chapters — one Markdown file
--
-- `body` holds the Markdown source verbatim, exactly as it would sit
-- on disk in content/<series>/<book>/<filename>. The HTML is never
-- stored: it is rendered on read by the same markdownToHtml the
-- tenant pages use, so a rendering fix applies retroactively to every
-- chapter without a migration.
--
-- kind mirrors the builder's filename convention:
--   cover | toc | intro | chapter | appendix | outro
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cms_chapters (
  id         TEXT PRIMARY KEY,
  book_id    TEXT NOT NULL,
  filename   TEXT NOT NULL,                              -- '30-chapter-01.md'
  slug       TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'chapter',
  chapter_index INTEGER,                                 -- 1-based, chapters only
  position   INTEGER NOT NULL DEFAULT 0,                 -- sort order in the book
  title      TEXT,
  title_en   TEXT,
  title_fr   TEXT,
  summary    TEXT,
  body       TEXT NOT NULL DEFAULT '',                   -- Markdown source
  words      INTEGER DEFAULT 0,
  minutes    INTEGER DEFAULT 0,
  status     TEXT NOT NULL DEFAULT 'draft',              -- 'draft' | 'published'
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  created_by TEXT,
  updated_by TEXT,
  UNIQUE (book_id, filename),
  FOREIGN KEY (book_id) REFERENCES cms_books(id) ON DELETE CASCADE
);

-- ------------------------------------------------------------------
-- cms_revisions — previous bodies, kept so an edit is undoable
--
-- Written BEFORE each update, capped per chapter by the handler.
-- This is deliberately not a full audit of every field: the thing an
-- editor actually loses by accident is prose.
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cms_revisions (
  id         TEXT PRIMARY KEY,
  chapter_id TEXT NOT NULL,
  body       TEXT NOT NULL,
  title      TEXT,
  words      INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  created_by TEXT,
  FOREIGN KEY (chapter_id) REFERENCES cms_chapters(id) ON DELETE CASCADE
);

-- ------------------------------------------------------------------
-- cms_pages — standalone Markdown pages (about, privacy, terms…)
--
-- Separate from chapters because they are not part of any book and
-- are addressed by path, not by book+order.
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cms_pages (
  id           TEXT PRIMARY KEY,
  slug         TEXT UNIQUE NOT NULL,                     -- 'about', 'privacy'
  title        TEXT NOT NULL,
  title_en     TEXT,
  title_fr     TEXT,
  description  TEXT,
  body         TEXT NOT NULL DEFAULT '',
  layout       TEXT DEFAULT 'page',                      -- 'page' | 'wide' | 'bare'
  nav_label    TEXT,                                     -- shown in nav when set
  nav_position INTEGER DEFAULT 0,
  status       TEXT NOT NULL DEFAULT 'draft',
  noindex      INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at   TEXT DEFAULT CURRENT_TIMESTAMP,
  created_by   TEXT,
  updated_by   TEXT
);

-- ------------------------------------------------------------------
-- cms_audit — who changed what
--
-- Append-only. Every mutating admin route writes one row; nothing
-- deletes from here except the retention sweep in the nightly cron.
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cms_audit (
  id         TEXT PRIMARY KEY,
  actor_id   TEXT,
  actor_name TEXT,
  action     TEXT NOT NULL,                              -- 'chapter.update'
  entity     TEXT,                                       -- 'chapter'
  entity_id  TEXT,
  detail     TEXT,                                       -- JSON
  ip_hash    TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- ------------------------------------------------------------------
-- Indexes
-- ------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_admin_users_name  ON admin_users(username);
CREATE INDEX IF NOT EXISTS idx_cms_series_slug   ON cms_series(slug);
CREATE INDEX IF NOT EXISTS idx_cms_series_status ON cms_series(status);
CREATE INDEX IF NOT EXISTS idx_cms_books_series  ON cms_books(series_id);
CREATE INDEX IF NOT EXISTS idx_cms_chapters_book ON cms_chapters(book_id);
CREATE INDEX IF NOT EXISTS idx_cms_chapters_pos  ON cms_chapters(book_id, position);
CREATE INDEX IF NOT EXISTS idx_cms_revisions_ch  ON cms_revisions(chapter_id);
CREATE INDEX IF NOT EXISTS idx_cms_pages_slug    ON cms_pages(slug);
CREATE INDEX IF NOT EXISTS idx_cms_pages_status  ON cms_pages(status);
CREATE INDEX IF NOT EXISTS idx_cms_audit_created ON cms_audit(created_at);
CREATE INDEX IF NOT EXISTS idx_cms_audit_actor   ON cms_audit(actor_id);
