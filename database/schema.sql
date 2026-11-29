-- SQLite schema for Kolkata Fatafat Virtual Points Game

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  display_name TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,              -- unique User ID (e.g. KF1001)
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  display_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',  -- active | blocked
  created_at TEXT NOT NULL,
  created_by TEXT,                  -- admin username/id
  FOREIGN KEY (created_by) REFERENCES admins(id)
);

CREATE TABLE IF NOT EXISTS wallets (
  user_id TEXT PRIMARY KEY,
  balance INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS points_transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,               -- admin_add | admin_deduct | play_bet | play_win | adjustment
  amount INTEGER NOT NULL,          -- signed? we store absolute amount and type indicates direction; amount is positive magnitude
  prev_balance INTEGER NOT NULL,
  new_balance INTEGER NOT NULL,
  admin_note TEXT,
  admin_id TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS game_rounds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  round_code TEXT NOT NULL,         -- R1..R8
  round_name TEXT NOT NULL,
  round_date TEXT NOT NULL,         -- YYYY-MM-DD
  draw_time TEXT NOT NULL,          -- HH:MM
  status TEXT NOT NULL DEFAULT 'open',  -- open | drawn | closed | cancelled
  status_manual INTEGER NOT NULL DEFAULT 0, -- 1 = admin set the status by hand
  result_single TEXT,               -- '0'..'9'
  result_patti TEXT,                -- '000'..'999'
  published_at TEXT,
  published_by TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(round_code, round_date)
);

CREATE TABLE IF NOT EXISTS tips (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',  -- draft | published
  created_at TEXT NOT NULL,
  published_at TEXT
);

CREATE TABLE IF NOT EXISTS game_plays (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  play_uid TEXT NOT NULL UNIQUE,    -- public play id
  user_id TEXT NOT NULL,
  round_id INTEGER NOT NULL,
  play_type TEXT NOT NULL,          -- single | patti
  pick TEXT NOT NULL,               -- '0'..'9' or '00'..'99'
  points INTEGER NOT NULL,          -- stake
  status TEXT NOT NULL DEFAULT 'pending',  -- pending | won | lost | cancelled
  payout INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  settled_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (round_id) REFERENCES game_rounds(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS game_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  round_id INTEGER NOT NULL UNIQUE,
  result_single TEXT NOT NULL,
  result_patti TEXT NOT NULL,
  published_at TEXT NOT NULL,
  published_by TEXT,
  FOREIGN KEY (round_id) REFERENCES game_rounds(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  subject_type TEXT NOT NULL,       -- admin | user
  subject_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_plays_user ON game_plays(user_id);
CREATE INDEX IF NOT EXISTS idx_plays_round ON game_plays(round_id);
CREATE INDEX IF NOT EXISTS idx_tx_user ON points_transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_rounds_date ON game_rounds(round_date);