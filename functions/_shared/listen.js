import { requireRecordClubOwner, requireUser } from "./auth.js";
import { HttpError } from "./http.js";
import { getWrappedUnlock, requireRecordGames } from "./record-access.js";
import { RECORD_SEASON } from "./records-config.js";
import { createSpotifyClient, ownerAccess, replacePlaylistItems } from "./spotify-owner.js";

// A mixtape volume is about one CD long.
export const MIXTAPE_TARGET_MS = 75 * 60 * 1000;
// Some old favorites have no cached track details; assume an ordinary song.
export const FALLBACK_TRACK_MS = 210_000;

const SPOTIFY_ID = /^[A-Za-z0-9]{1,64}$/;

export function isSpotifyId(value) {
  return SPOTIFY_ID.test(String(value || ""));
}

// Listen opens with the minigames. Only the owner manages the Spotify playlists.
export async function requireListener(env, request) {
  const user = await requireUser(env, request);
  if (!user.groupId) throw new HttpError("This account is not in a Record Club group.", 403, "group_required");
  requireRecordGames(env, user);
  return user;
}

// Who picked a record, their notes and hearts, and each friend's tape give away the
// minigames' answers, so they open with Liner Notes and the lists.
export async function canSeePickers(db, user) {
  return (await getWrappedUnlock(db, user)).unlocked;
}

export function requirePlaylistManager(user) {
  requireRecordClubOwner(user);
}

// cyrb53: a small, stable string hash. It orders tracks the same way on every
// request for one seed, so a playlist only moves when its songs or seed change.
export function stableHash(text) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

export function seededOrder(items, seed, idOf) {
  return items
    .map((item) => ({ item, id: idOf(item), key: stableHash(`${seed}:${idOf(item)}`) }))
    .sort((left, right) => left.key - right.key || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
    .map(({ item }) => item);
}

// Cut an ordered list into contiguous volumes of nearly equal length. Each
// track goes to the volume that holds its midpoint.
export function splitIntoVolumes(tracks, targetMs = MIXTAPE_TARGET_MS) {
  if (!tracks.length) return [];
  const total = tracks.reduce((sum, track) => sum + track.durationMs, 0);
  const count = Math.max(1, Math.round(total / targetMs));
  const size = total / count;
  const volumes = Array.from({ length: count }, () => []);
  let elapsed = 0;
  for (const track of tracks) {
    const middle = elapsed + track.durationMs / 2;
    volumes[Math.min(count - 1, Math.floor(middle / size))].push(track);
    elapsed += track.durationMs;
  }
  return volumes.filter((volume) => volume.length);
}

function planEntry({ tracks, ...details }) {
  const trackIds = tracks.map((track) => track.spotifyId);
  return {
    ...details,
    trackIds,
    trackCount: trackIds.length,
    durationMs: tracks.reduce((sum, track) => sum + track.durationMs, 0),
    contentHash: stableHash(JSON.stringify([details.name, details.description, trackIds])).toString(36),
  };
}

// tracks: one row per member and standout or hearted song.
export function buildPlaylistPlan({ groupName, season, seed, members, tracks }) {
  const songs = new Map();
  for (const track of tracks) {
    if (!isSpotifyId(track.spotifyId) || songs.has(track.spotifyId)) continue;
    const durationMs = Number(track.durationMs) > 0 ? Number(track.durationMs) : FALLBACK_TRACK_MS;
    songs.set(track.spotifyId, { spotifyId: track.spotifyId, durationMs });
  }

  const volumes = splitIntoVolumes(seededOrder([...songs.values()], seed, (song) => song.spotifyId));
  const plan = volumes.map((volumeTracks, index) => planEntry({
    key: `mixtape:${index + 1}`,
    kind: "mixtape",
    volume: index + 1,
    name: `${groupName} Mixtape Vol. ${index + 1}`,
    description: `Standout and hearted songs from the ${groupName} Record Club ${season} ballots, shuffled. Volume ${index + 1} of ${volumes.length}.`,
    tracks: volumeTracks,
  }));

  for (const member of members) {
    const own = new Map();
    for (const track of tracks) {
      if (track.userId === member.userId && songs.has(track.spotifyId)) own.set(track.spotifyId, songs.get(track.spotifyId));
    }
    if (!own.size) continue;
    plan.push(planEntry({
      key: `friend:${member.userId}`,
      kind: "friend",
      userId: member.userId,
      username: member.username,
      name: `${member.username}'s tape · ${groupName}`,
      description: `${member.username}'s standout and hearted songs from Record Club ${season}, shuffled.`,
      tracks: seededOrder([...own.values()], `${seed}:${member.userId}`, (song) => song.spotifyId),
    }));
  }
  return plan;
}

// Spin offers records other members picked. Unheard records come first; once
// every record is heard, any of them can come back.
export function chooseSpin({ albumIds, ownAlbumIds, heardAlbumIds, excludeId = null, random = Math.random }) {
  const own = new Set(ownAlbumIds);
  const heard = new Set(heardAlbumIds);
  const pool = [...new Set(albumIds)].filter((id) => !own.has(id));
  const unheard = pool.filter((id) => !heard.has(id));
  const allHeard = pool.length > 0 && unheard.length === 0;
  let candidates = allHeard ? pool : unheard;
  if (excludeId && candidates.length > 1) candidates = candidates.filter((id) => id !== excludeId);
  return {
    albumId: candidates.length ? candidates[Math.floor(random() * candidates.length)] : null,
    allHeard,
  };
}

function albumSummary(row) {
  return {
    spotifyId: row.spotifyId,
    name: row.name,
    artistName: row.artistName,
    imageUrl: row.imageUrl,
    spotifyUrl: row.spotifyUrl,
    releaseDate: row.releaseDate,
    totalTracks: Number(row.totalTracks || 0),
  };
}

export async function loadAlbumShelf(db, user) {
  const [picksResult, heardResult] = await db.batch([
    db.prepare(
      `SELECT li.user_id AS userId, u.username, li.review,
         a.spotify_id AS spotifyId, a.name, a.artist_name AS artistName,
         a.image_url AS imageUrl, a.spotify_url AS spotifyUrl,
         a.release_date AS releaseDate, a.total_tracks AS totalTracks
       FROM record_list_items li
       JOIN record_users u ON u.id = li.user_id
       JOIN record_albums a ON a.spotify_id = li.spotify_album_id
       WHERE u.group_id = ? AND li.season = ?
       ORDER BY u.username COLLATE NOCASE, a.spotify_id`,
    ).bind(user.groupId, RECORD_SEASON),
    db.prepare(
      `SELECT spotify_album_id AS albumId, created_at AS heardAt
       FROM record_heard_albums WHERE user_id = ?
       ORDER BY created_at DESC, spotify_album_id`,
    ).bind(user.id),
  ]);

  const albums = new Map();
  for (const pick of picksResult.results || []) {
    const entry = albums.get(pick.spotifyId) || { album: albumSummary(pick), pickers: [] };
    entry.pickers.push({ userId: pick.userId, username: pick.username, review: String(pick.review || "").trim() });
    albums.set(pick.spotifyId, entry);
  }
  const ownAlbumIds = [...albums.values()]
    .filter((entry) => entry.pickers.some((picker) => picker.userId === user.id))
    .map((entry) => entry.album.spotifyId);
  return { albums, ownAlbumIds, heardRows: heardResult.results || [] };
}

// pickedBy stays empty unless the member may see who picked what (canSeePickers).
export function summarizeShelf({ albums, ownAlbumIds, heardRows }, { showPickers = false } = {}) {
  const own = new Set(ownAlbumIds);
  const heard = heardRows.filter((row) => albums.has(row.albumId) && !own.has(row.albumId));
  return {
    progress: { heard: heard.length, total: [...albums.keys()].filter((id) => !own.has(id)).length },
    heardAlbums: heard.map((row) => {
      const { album, pickers } = albums.get(row.albumId);
      return { ...album, heardAt: row.heardAt, pickedBy: showPickers ? pickers.map((picker) => picker.username) : [] };
    }),
  };
}

export async function loadPlaylistSource(db, user) {
  const [groupResult, membersResult, tracksResult, rowsResult] = await db.batch([
    db.prepare("SELECT name FROM record_groups WHERE id = ?").bind(user.groupId),
    db.prepare(
      `SELECT id AS userId, username FROM record_users
       WHERE group_id = ? ORDER BY username COLLATE NOCASE`,
    ).bind(user.groupId),
    db.prepare(
      `SELECT picks.user_id AS userId, picks.spotify_track_id AS spotifyId,
         COALESCE(t.duration_ms, 0) AS durationMs
       FROM (
         SELECT user_id, spotify_track_id FROM record_standout_tracks WHERE season = ?
         UNION
         SELECT user_id, spotify_track_id FROM record_track_favorites WHERE season = ?
       ) picks
       JOIN record_users u ON u.id = picks.user_id
       LEFT JOIN record_tracks t ON t.spotify_id = picks.spotify_track_id
       WHERE u.group_id = ?
       ORDER BY picks.user_id, picks.spotify_track_id`,
    ).bind(RECORD_SEASON, RECORD_SEASON, user.groupId),
    db.prepare(
      `SELECT playlist_key AS key, spotify_playlist_id AS spotifyPlaylistId,
         spotify_owner_id AS spotifyOwnerId, name, track_count AS trackCount,
         duration_ms AS durationMs, content_hash AS contentHash, synced_at AS syncedAt
       FROM record_playlists WHERE group_id = ? AND season = ?`,
    ).bind(user.groupId, RECORD_SEASON),
  ]);

  const seed = await shuffleSeed(db, user.groupId);
  const groupName = groupResult.results?.[0]?.name || "Record Club";
  return {
    groupName,
    plan: buildPlaylistPlan({
      groupName,
      season: RECORD_SEASON,
      seed,
      members: membersResult.results || [],
      tracks: tracksResult.results || [],
    }),
    rows: rowsResult.results || [],
  };
}

function randomSeed() {
  return [...crypto.getRandomValues(new Uint8Array(12))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function shuffleSeed(db, groupId) {
  await db.prepare(
    `INSERT OR IGNORE INTO record_playlist_shuffles (group_id, season, seed, created_at)
     VALUES (?, ?, ?, ?)`,
  ).bind(groupId, RECORD_SEASON, randomSeed(), new Date().toISOString()).run();
  const row = await db.prepare(
    "SELECT seed FROM record_playlist_shuffles WHERE group_id = ? AND season = ?",
  ).bind(groupId, RECORD_SEASON).first();
  return row.seed;
}

export async function reshuffle(db, groupId) {
  await db.prepare(
    `INSERT INTO record_playlist_shuffles (group_id, season, seed, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(group_id, season) DO UPDATE SET seed = excluded.seed, created_at = excluded.created_at`,
  ).bind(groupId, RECORD_SEASON, randomSeed(), new Date().toISOString()).run();
}

// "new": not on the connected Spotify account yet. "changed": on Spotify, but
// its songs or name differ from the plan. "retired": a volume the plan no
// longer has, still holding songs on Spotify.
export function describePlaylists({ plan, rows }, ownerId) {
  const rowsByKey = new Map(rows.map((row) => [row.key, row]));
  const describe = (entry) => {
    const row = rowsByKey.get(entry.key);
    const onSpotify = row && (!ownerId || row.spotifyOwnerId === ownerId);
    return {
      key: entry.key,
      kind: entry.kind,
      volume: entry.volume,
      username: entry.username,
      name: entry.name,
      trackCount: entry.trackCount,
      durationMs: entry.durationMs,
      status: !onSpotify ? "new" : row.contentHash === entry.contentHash ? "synced" : "changed",
      spotifyPlaylistId: row?.spotifyPlaylistId || null,
    };
  };
  const planned = new Set(plan.map((entry) => entry.key));
  return {
    mixtapes: plan.filter((entry) => entry.kind === "mixtape").map(describe),
    friends: plan.filter((entry) => entry.kind === "friend").map(describe),
    retired: rows
      .filter((row) => !planned.has(row.key) && row.trackCount > 0)
      .map((row) => ({ key: row.key, name: row.name, trackCount: row.trackCount, status: "retired", spotifyPlaylistId: row.spotifyPlaylistId })),
  };
}

async function savePlaylistRow(db, user, key, values) {
  const now = new Date().toISOString();
  await db.prepare(
    `INSERT INTO record_playlists
       (group_id, season, playlist_key, spotify_playlist_id, spotify_owner_id, name,
        track_count, duration_ms, content_hash, created_at, synced_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(group_id, season, playlist_key) DO UPDATE SET
       spotify_playlist_id = excluded.spotify_playlist_id,
       spotify_owner_id = excluded.spotify_owner_id,
       name = excluded.name,
       track_count = excluded.track_count,
       duration_ms = excluded.duration_ms,
       content_hash = excluded.content_hash,
       synced_at = excluded.synced_at`,
  ).bind(
    user.groupId,
    RECORD_SEASON,
    key,
    values.spotifyPlaylistId,
    values.spotifyOwnerId,
    values.name,
    values.trackCount,
    values.durationMs,
    values.contentHash,
    now,
    now,
  ).run();
}

// Bring one playlist on Spotify in line with the plan. A retired volume is
// emptied, not deleted, so a later, longer plan can use it again.
export async function syncPlaylist(db, env, user, key, fetchImpl = fetch) {
  const source = await loadPlaylistSource(db, user);
  const entry = source.plan.find((item) => item.key === key);
  const row = source.rows.find((item) => item.key === key);
  if (!entry && !row) throw new HttpError("That playlist is not part of this group.", 404, "playlist_not_found");

  const owner = await ownerAccess(db, env, fetchImpl);
  const call = createSpotifyClient(owner.accessToken, fetchImpl);
  const target = entry || { name: row.name, trackIds: [], trackCount: 0, durationMs: 0, contentHash: "retired" };
  let playlistId = row && row.spotifyOwnerId === owner.spotifyUserId ? row.spotifyPlaylistId : null;

  if (playlistId) {
    try {
      await call("PUT", `/playlists/${encodeURIComponent(playlistId)}`, {
        name: target.name,
        ...(target.description ? { description: target.description } : {}),
      });
    } catch (error) {
      if (error?.code !== "spotify_item_missing") throw error;
      playlistId = null;
    }
  }

  if (!playlistId) {
    if (!entry) {
      // The old playlist is gone or on another account; stop listing it.
      await savePlaylistRow(db, user, key, { ...row, trackCount: 0, durationMs: 0, contentHash: "retired" });
      return { key, status: "emptied", spotifyPlaylistId: null };
    }
    const created = await call("POST", "/me/playlists", {
      name: target.name,
      description: target.description,
      public: false,
    });
    if (!isSpotifyId(created?.id)) throw new HttpError("Spotify did not create the playlist.", 502, "spotify_request_failed");
    playlistId = created.id;
    // Remember the new playlist before filling it, so a failed fill reuses it.
    await savePlaylistRow(db, user, key, {
      spotifyPlaylistId: playlistId,
      spotifyOwnerId: owner.spotifyUserId,
      name: target.name,
      trackCount: 0,
      durationMs: 0,
      contentHash: "",
    });
  }

  await replacePlaylistItems(call, playlistId, target.trackIds);
  await savePlaylistRow(db, user, key, {
    spotifyPlaylistId: playlistId,
    spotifyOwnerId: owner.spotifyUserId,
    name: target.name,
    trackCount: target.trackCount,
    durationMs: target.durationMs,
    contentHash: target.contentHash,
  });
  return { key, status: entry ? "synced" : "emptied", spotifyPlaylistId: playlistId };
}
