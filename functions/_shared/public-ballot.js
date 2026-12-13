// Public ballots: a member's finished ballot, readable by anyone who has its link
// (/records/ballot/<token>). The token is 128 random bits, so the link cannot be guessed.
// Only a member can make their own ballot public or private (functions/api/ballot-share.js);
// the page and its data (functions/api/public-ballot.js) need no sign-in.
import { RECORD_SEASON } from "./records-config.js";

export const BALLOT_PATH = "/records/ballot/";
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{22}$/;

export function newBallotToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function ballotPath(token) {
  return `${BALLOT_PATH}${token}`;
}

// The member's link while their ballot is public, or null.
export async function getShareState(db, userId, season = RECORD_SEASON) {
  const row = await db.prepare(
    `SELECT token FROM record_public_ballots
     WHERE user_id = ? AND season = ? AND is_public = 1`,
  ).bind(userId, season).first();
  return row?.token ? { shared: true, path: ballotPath(row.token) } : { shared: false, path: null };
}

// Make the member's ballot public (a link is made the first time) or private (the link is
// kept for next time, but stops working).
export async function setShareState(db, userId, isPublic, { season = RECORD_SEASON, now = new Date() } = {}) {
  const stamp = now.toISOString();
  if (isPublic) {
    await db.prepare(
      `INSERT INTO record_public_ballots (user_id, season, token, is_public, created_at, updated_at)
       VALUES (?1, ?2, ?3, 1, ?4, ?4)
       ON CONFLICT (user_id, season) DO UPDATE SET is_public = 1, updated_at = excluded.updated_at`,
    ).bind(userId, season, newBallotToken(), stamp).run();
  } else {
    await db.prepare(
      `UPDATE record_public_ballots SET is_public = 0, updated_at = ?3
       WHERE user_id = ?1 AND season = ?2`,
    ).bind(userId, season, stamp).run();
  }
  return getShareState(db, userId, season);
}

// The ballot behind a link, or null when the link is wrong or the ballot is private.
// Nothing here names a user ID or group: only what the member chose to publish.
export async function getPublicBallot(db, token) {
  if (!TOKEN_PATTERN.test(String(token || ""))) return null;
  const owner = await db.prepare(
    `SELECT pb.user_id AS userId, pb.season, u.username
     FROM record_public_ballots pb
     JOIN record_users u ON u.id = pb.user_id
     WHERE pb.token = ? AND pb.is_public = 1`,
  ).bind(token).first();
  if (!owner) return null;

  const [albums, standouts, favorites] = await db.batch([
    db.prepare(
      `SELECT
         li.review,
         a.spotify_id AS spotifyId,
         a.name,
         a.artist_name AS artistName,
         a.image_url AS imageUrl,
         a.release_date AS releaseDate
       FROM record_list_items li
       JOIN record_albums a ON a.spotify_id = li.spotify_album_id
       WHERE li.user_id = ? AND li.season = ?
       ORDER BY lower(a.artist_name), lower(a.name), a.spotify_id`,
    ).bind(owner.userId, owner.season),
    db.prepare(
      `SELECT
         st.review,
         t.spotify_id AS spotifyId,
         t.name,
         t.artist_name AS artistName,
         t.album_name AS albumName,
         t.image_url AS imageUrl
       FROM record_standout_tracks st
       JOIN record_tracks t ON t.spotify_id = st.spotify_track_id
       WHERE st.user_id = ? AND st.season = ?
       ORDER BY lower(t.artist_name), lower(t.name), t.spotify_id`,
    ).bind(owner.userId, owner.season),
    db.prepare(
      `SELECT
         f.spotify_album_id AS albumSpotifyId,
         f.spotify_track_id AS spotifyId,
         t.name
       FROM record_track_favorites f
       LEFT JOIN record_tracks t ON t.spotify_id = f.spotify_track_id
       WHERE f.user_id = ? AND f.season = ?
       ORDER BY f.spotify_album_id, f.spotify_track_id`,
    ).bind(owner.userId, owner.season),
  ]);

  return {
    season: owner.season,
    username: owner.username,
    albums: albums.results || [],
    standouts: standouts.results || [],
    favorites: favorites.results || [],
  };
}
