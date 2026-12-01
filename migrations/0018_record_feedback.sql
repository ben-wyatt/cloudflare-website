-- Feedback and feature requests sent from the last Liner Notes slide (functions/api/feedback.js).
-- One row per message; read them with scripts/read-feedback.mjs. Safe to run twice.
CREATE TABLE IF NOT EXISTS record_feedback (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  group_id TEXT,
  season INTEGER NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES record_users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS record_feedback_user ON record_feedback (user_id, season);
