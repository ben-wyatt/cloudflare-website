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

// The member's link while their ballot is public, or null. previewReady: the link's picture
// (see below) has been made.
export async function getShareState(db, userId, season = RECORD_SEASON) {
  const row = await db.prepare(
    `SELECT token FROM record_public_ballots
     WHERE user_id = ? AND season = ? AND is_public = 1`,
  ).bind(userId, season).first();
  if (!row?.token) return { shared: false, path: null, previewReady: false };
  const preview = await db.prepare(
    "SELECT updated_at AS updatedAt FROM record_ballot_previews WHERE user_id = ? AND season = ?",
  ).bind(userId, season).first();
  return { shared: true, path: ballotPath(row.token), previewReady: Boolean(preview) };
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

// The picture a chat app shows for the link: a JPEG the member's browser draws and uploads.
export const MAX_PREVIEW_BYTES = 700_000;
const MIN_PREVIEW_BYTES = 1000;

export function isJpeg(bytes) {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

export function bytesToBase64(bytes) {
  let binary = "";
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return btoa(binary);
}

export function base64ToBytes(text) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

// Keep the member's picture for this season. Only a JPEG of sensible size is kept.
export async function savePreviewImage(db, userId, bytes, { season = RECORD_SEASON, now = new Date() } = {}) {
  if (!isJpeg(bytes) || bytes.length < MIN_PREVIEW_BYTES || bytes.length > MAX_PREVIEW_BYTES) return null;
  const stamp = now.toISOString();
  await db.prepare(
    `INSERT INTO record_ballot_previews (user_id, season, image_base64, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?4)
     ON CONFLICT (user_id, season) DO UPDATE SET
       image_base64 = excluded.image_base64, updated_at = excluded.updated_at`,
  ).bind(userId, season, bytesToBase64(bytes), stamp).run();
  return now.getTime();
}

// When the picture behind a public link was made (a number that changes with the picture), or null.
export async function getPreviewVersion(db, token) {
  if (!TOKEN_PATTERN.test(String(token || ""))) return null;
  const row = await db.prepare(
    `SELECT pv.updated_at AS updatedAt
     FROM record_public_ballots pb
     JOIN record_ballot_previews pv ON pv.user_id = pb.user_id AND pv.season = pb.season
     WHERE pb.token = ? AND pb.is_public = 1`,
  ).bind(token).first();
  return row?.updatedAt ? Date.parse(row.updatedAt) || 1 : null;
}

// The JPEG bytes behind a public link, or null while the ballot is private.
export async function getPreviewImage(db, token) {
  if (!TOKEN_PATTERN.test(String(token || ""))) return null;
  const row = await db.prepare(
    `SELECT pv.image_base64 AS image
     FROM record_public_ballots pb
     JOIN record_ballot_previews pv ON pv.user_id = pb.user_id AND pv.season = pb.season
     WHERE pb.token = ? AND pb.is_public = 1`,
  ).bind(token).first();
  return row?.image ? base64ToBytes(row.image) : null;
}
