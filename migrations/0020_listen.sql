-- Listen: records each member has heard, and the Spotify playlists made from
-- the group's standout and hearted tracks.

CREATE TABLE IF NOT EXISTS record_heard_albums (
  user_id TEXT NOT NULL,
  spotify_album_id TEXT NOT NULL CHECK (length(spotify_album_id) BETWEEN 1 AND 64),
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, spotify_album_id),
  FOREIGN KEY (user_id) REFERENCES record_users(id) ON DELETE CASCADE
);

-- One Spotify account owns every Record Club playlist. The token column holds
-- an AES-GCM ciphertext; the key is the SPOTIFY_TOKEN_KEY Pages secret.
CREATE TABLE IF NOT EXISTS record_spotify_owner (
  id TEXT PRIMARY KEY CHECK (id = 'owner'),
  spotify_user_id TEXT NOT NULL,
  display_name TEXT,
  token_cipher TEXT NOT NULL,
  connected_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- The seed fixes each group's shuffled order until someone reshuffles it.
CREATE TABLE IF NOT EXISTS record_playlist_shuffles (
  group_id TEXT NOT NULL REFERENCES record_groups(id),
  season INTEGER NOT NULL,
  seed TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (group_id, season)
);

-- playlist_key is "mixtape:<volume>" or "friend:<user id>".
CREATE TABLE IF NOT EXISTS record_playlists (
  group_id TEXT NOT NULL REFERENCES record_groups(id),
  season INTEGER NOT NULL,
  playlist_key TEXT NOT NULL,
  spotify_playlist_id TEXT NOT NULL,
  spotify_owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  track_count INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  content_hash TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  synced_at TEXT NOT NULL,
  PRIMARY KEY (group_id, season, playlist_key)
);
