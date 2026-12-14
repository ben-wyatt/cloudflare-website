-- The picture a chat app shows for a public ballot link: a 2x2 of covers with a banner. The
-- member's browser draws it (assets/js/ballot-preview.js) and uploads it; image_base64 is a
-- JPEG. Safe to run twice.
CREATE TABLE IF NOT EXISTS record_ballot_previews (
  user_id TEXT NOT NULL,
  season INTEGER NOT NULL,
  image_base64 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, season),
  FOREIGN KEY (user_id) REFERENCES record_users(id) ON DELETE CASCADE
);
