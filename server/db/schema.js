const Database = require('better-sqlite3');
const path = require('path');

const db = new Database(path.join(__dirname, '..', 'tiktweak.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// --- OLTP schema, 3NF normalized ---
// Access patterns:
//   user by tiktok_id  — high freq (auth)        <10ms
//   user by username    — high freq (widget URLs) <10ms
//   config by user_id   — high freq (page loads)  <10ms
//   subscription status — high freq (plan gate)   <10ms
//   active bridges      — medium freq             <50ms

db.exec(`
  -- Core identity, no billing/subscription data mixed in
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    tiktok_id     TEXT    UNIQUE NOT NULL,
    username      TEXT    UNIQUE NOT NULL,
    display_name  TEXT,
    avatar_url    TEXT,
    widget_token  TEXT    UNIQUE NOT NULL,
    created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
    last_login    TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  -- Subscriptions separated: one user has zero or one active sub
  CREATE TABLE IF NOT EXISTS subscriptions (
    id                      INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id                 INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    plan                    TEXT    NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro', 'enterprise')),
    status                  TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'past_due', 'canceled', 'trialing')),
    stripe_customer_id      TEXT,
    stripe_subscription_id  TEXT    UNIQUE,
    current_period_start    TEXT,
    current_period_end      TEXT,
    created_at              TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at              TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  -- Widget/theme config stored as JSON blob per user
  CREATE TABLE IF NOT EXISTS user_config (
    user_id     INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    config      TEXT    NOT NULL DEFAULT '{}',
    updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  -- Active bridge connections for cleanup and concurrency limits
  CREATE TABLE IF NOT EXISTS bridge_sessions (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tiktok_username TEXT NOT NULL,
    started_at  TEXT    NOT NULL DEFAULT (datetime('now')),
    last_ping   TEXT    NOT NULL DEFAULT (datetime('now')),
    pid         INTEGER
  );

  -- Feature usage for analytics and abuse detection
  CREATE TABLE IF NOT EXISTS usage_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    feature     TEXT    NOT NULL,
    count       INTEGER NOT NULL DEFAULT 1,
    day         TEXT    NOT NULL DEFAULT (date('now'))
  );

  -- Indexes: cover the high-frequency access patterns
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_tiktok_id   ON users(tiktok_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username     ON users(username);

  -- Sub lookup by user (plan gating on every request)
  CREATE INDEX IF NOT EXISTS idx_subs_user_status
    ON subscriptions(user_id, status);

  -- Stripe webhook lookups
  CREATE INDEX IF NOT EXISTS idx_subs_stripe_customer
    ON subscriptions(stripe_customer_id);

  -- Active bridge cleanup
  CREATE INDEX IF NOT EXISTS idx_bridge_user
    ON bridge_sessions(user_id);

  -- Usage rollups per user per day
  CREATE UNIQUE INDEX IF NOT EXISTS idx_usage_user_feature_day
    ON usage_log(user_id, feature, day);
`);

// --- Prepared statements for hot paths ---
const crypto = require('crypto');
function genToken() { return crypto.randomBytes(24).toString('base64url'); }

const queries = {
  getUserByTiktokId:  db.prepare('SELECT * FROM users WHERE tiktok_id = ?'),
  getUserByUsername:   db.prepare('SELECT * FROM users WHERE username = ?'),
  getUserById:        db.prepare('SELECT * FROM users WHERE id = ?'),
  getUserByToken:     db.prepare('SELECT * FROM users WHERE widget_token = ?'),

  upsertUser: db.prepare(`
    INSERT INTO users (tiktok_id, username, display_name, avatar_url, widget_token, last_login)
    VALUES (?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(tiktok_id) DO UPDATE SET
      username = excluded.username,
      display_name = excluded.display_name,
      avatar_url = excluded.avatar_url,
      last_login = datetime('now')
    RETURNING *
  `),

  regenerateToken: db.prepare(`
    UPDATE users SET widget_token = ? WHERE id = ? RETURNING widget_token
  `),

  getActiveSub: db.prepare(`
    SELECT * FROM subscriptions
    WHERE user_id = ? AND status IN ('active', 'trialing')
    ORDER BY created_at DESC LIMIT 1
  `),

  getPlan: db.prepare(`
    SELECT COALESCE(s.plan, 'free') as plan
    FROM users u
    LEFT JOIN subscriptions s ON s.user_id = u.id AND s.status IN ('active', 'trialing')
    WHERE u.id = ?
  `),

  upsertConfig: db.prepare(`
    INSERT INTO user_config (user_id, config, updated_at)
    VALUES (?, ?, datetime('now'))
    ON CONFLICT(user_id) DO UPDATE SET
      config = excluded.config,
      updated_at = datetime('now')
  `),

  getConfig: db.prepare('SELECT config FROM user_config WHERE user_id = ?'),

  createBridgeSession: db.prepare(`
    INSERT INTO bridge_sessions (user_id, tiktok_username, pid)
    VALUES (?, ?, ?)
  `),

  deleteBridgeSession: db.prepare(
    'DELETE FROM bridge_sessions WHERE user_id = ?'
  ),

  getActiveBridge: db.prepare(
    'SELECT * FROM bridge_sessions WHERE user_id = ? ORDER BY started_at DESC LIMIT 1'
  ),

  bumpUsage: db.prepare(`
    INSERT INTO usage_log (user_id, feature, day, count)
    VALUES (?, ?, date('now'), 1)
    ON CONFLICT(user_id, feature, day) DO UPDATE SET
      count = count + 1
  `),
};

module.exports = { db, queries, genToken };
