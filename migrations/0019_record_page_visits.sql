-- One row each time a member opens Liner Notes or the group's lists, or is dealt a Crates or
-- Mixtapes round (recordVisit in functions/_shared/record-activity.js). These pages leave no
-- other trace; the owner's activity page (/records/activity/) reads them. Safe to run twice.
CREATE TABLE IF NOT EXISTS record_page_visits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  page TEXT NOT NULL CHECK (page IN ('liner-notes', 'lists', 'crates', 'mixtapes')),
  visited_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES record_users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS record_page_visits_user ON record_page_visits (user_id, page, visited_at);
CREATE INDEX IF NOT EXISTS record_page_visits_time ON record_page_visits (visited_at);
