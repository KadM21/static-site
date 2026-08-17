-- ===================================================================
-- D1 schema — metax.academy
-- Apply with:
--   npx wrangler d1 execute metax-db --file=schema.sql --remote
-- Safe to re-run: every statement is IF NOT EXISTS.
-- ===================================================================

-- ------------------------------------------------------------------
-- users — one row per authenticated identity (OAuth)
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id          TEXT PRIMARY KEY,
  email       TEXT UNIQUE NOT NULL,
  name        TEXT,
  avatar_url  TEXT,
  provider    TEXT NOT NULL,           -- 'google' | 'github'
  provider_id TEXT NOT NULL,
  created_at  TEXT DEFAULT CURRENT_TIMESTAMP,
  last_login  TEXT
);

-- ------------------------------------------------------------------
-- user_data — the reader's IndexedDB snapshot, synced from the device
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_data (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  payload    TEXT NOT NULL,            -- JSON blob from OmegaDB.exportAll()
  created_at TEXT NOT NULL,
  synced_at  TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- ------------------------------------------------------------------
-- entitlements — server-side truth for book unlocks
--
-- This is what makes an unlock survive a cache wipe and follow the
-- reader across devices. The client keeps using IndexedDB as its
-- fast local cache; this table is the authority once signed in.
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS entitlements (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  book_id    TEXT NOT NULL,
  mode       TEXT NOT NULL,            -- 'quiz' | 'affiliate' | 'purchase' | 'grant'
  detail     TEXT,                     -- JSON: score, txid, referral count…
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, book_id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- ------------------------------------------------------------------
-- referrals — server-side affiliate ledger
--
-- The client-only signed-receipt scheme still works offline, but once
-- signed in the count is verified here, so a reader cannot mint their
-- own referrals by clearing storage.
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS referrals (
  id          TEXT PRIMARY KEY,
  referrer_id TEXT NOT NULL,           -- users.id who owns the code
  code        TEXT NOT NULL,
  visitor_id  TEXT NOT NULL,           -- anonymous device id of the referred visitor
  status      TEXT DEFAULT 'confirmed',
  ip_hash     TEXT,                    -- hashed, for abuse detection only
  created_at  TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (referrer_id, visitor_id),
  FOREIGN KEY (referrer_id) REFERENCES users(id)
);

-- ------------------------------------------------------------------
-- referral_codes — maps a public code to its owner
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS referral_codes (
  code       TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- ------------------------------------------------------------------
-- sites — SaaS subdomain provisioning (<sub>.metax.academy)
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sites (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  subdomain  TEXT UNIQUE NOT NULL,
  name       TEXT NOT NULL,
  config     TEXT,                     -- JSON site settings
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- ------------------------------------------------------------------
-- uploaded_files — metadata for Markdown stored in R2
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS uploaded_files (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  filename    TEXT NOT NULL,
  r2_key      TEXT NOT NULL,
  size        INTEGER DEFAULT 0,
  content_type TEXT,
  uploaded_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- ------------------------------------------------------------------
-- orders — Binance Pay payment tracking
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS orders (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL,
  book_id           TEXT,
  merchant_trade_no TEXT UNIQUE NOT NULL,
  amount            REAL NOT NULL,
  currency          TEXT DEFAULT 'USDT',
  status            TEXT DEFAULT 'pending',   -- pending | paid | failed | expired
  binance_order_id  TEXT,
  created_at        TEXT DEFAULT CURRENT_TIMESTAMP,
  paid_at           TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- ------------------------------------------------------------------
-- api_keys — programmatic access (CLI, integrations)
-- Only the SHA-256 hash of the key is stored.
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS api_keys (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  key_hash   TEXT UNIQUE NOT NULL,
  key_prefix TEXT NOT NULL,            -- first 8 chars, shown in the UI
  name       TEXT,
  active     INTEGER DEFAULT 1,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  last_used  TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- ------------------------------------------------------------------
-- oauth_states — short-lived CSRF state for the OAuth handshake
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS oauth_states (
  state      TEXT PRIMARY KEY,
  provider   TEXT NOT NULL,
  redirect   TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- ------------------------------------------------------------------
-- Indexes
-- ------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_user_data_user     ON user_data(user_id);
CREATE INDEX IF NOT EXISTS idx_entitlements_user  ON entitlements(user_id);
CREATE INDEX IF NOT EXISTS idx_referrals_referrer ON referrals(referrer_id);
CREATE INDEX IF NOT EXISTS idx_referral_codes_usr ON referral_codes(user_id);
CREATE INDEX IF NOT EXISTS idx_sites_subdomain    ON sites(subdomain);
CREATE INDEX IF NOT EXISTS idx_sites_user         ON sites(user_id);
CREATE INDEX IF NOT EXISTS idx_files_user         ON uploaded_files(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_user        ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_trade_no    ON orders(merchant_trade_no);
CREATE INDEX IF NOT EXISTS idx_api_keys_hash      ON api_keys(key_hash);
