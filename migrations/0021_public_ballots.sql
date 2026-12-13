-- A member can make their finished ballot public: anyone with its link, signed in or not,
-- can read it (/records/ballot/<token>). The token stays the same when the ballot goes
-- private and public again, so a link already sent starts working again. Safe to run twice.
CREATE TABLE IF NOT EXISTS record_public_ballots (
  user_id TEXT NOT NULL,
  season INTEGER NOT NULL,
  token TEXT NOT NULL UNIQUE CHECK (length(token) = 22),
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, season),
  FOREIGN KEY (user_id) REFERENCES record_users(id) ON DELETE CASCADE
);
