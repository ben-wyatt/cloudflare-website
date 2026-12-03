import { handleApiError, json, requireDb } from "../../_shared/http.js";
import {
  canSeePickers,
  chooseSpin,
  isSpotifyId,
  loadAlbumShelf,
  requireListener,
  summarizeShelf,
} from "../../_shared/listen.js";
import { RECORD_SEASON } from "../../_shared/records-config.js";

export async function onRequestGet({ request, env }) {
  try {
    const user = await requireListener(env, request);
    const db = requireDb(env);
    const shelf = await loadAlbumShelf(db, user);
    const exclude = new URL(request.url).searchParams.get("exclude");
    const heardAlbumIds = shelf.heardRows.map((row) => row.albumId);
    const choice = chooseSpin({
      albumIds: [...shelf.albums.keys()],
      ownAlbumIds: shelf.ownAlbumIds,
      heardAlbumIds,
      excludeId: isSpotifyId(exclude) ? exclude : null,
    });
    const { progress } = summarizeShelf(shelf);
    if (!choice.albumId) return json({ progress, spin: null });

    const entry = shelf.albums.get(choice.albumId);
    const spin = {
      album: entry.album,
      allHeard: choice.allHeard,
      heard: heardAlbumIds.includes(choice.albumId),
    };
    if (!(await canSeePickers(db, user))) return json({ progress, spin: { ...spin, locked: true, pickers: [] } });

    const favorites = await db.prepare(
      `SELECT f.user_id AS userId, f.spotify_track_id AS spotifyId, t.name
       FROM record_track_favorites f
       JOIN record_users u ON u.id = f.user_id
       LEFT JOIN record_tracks t ON t.spotify_id = f.spotify_track_id
       WHERE u.group_id = ? AND f.season = ? AND f.spotify_album_id = ?
       ORDER BY f.created_at, f.rowid`,
    ).bind(user.groupId, RECORD_SEASON, choice.albumId).all();

    return json({
      progress,
      spin: {
        ...spin,
        locked: false,
        pickers: entry.pickers.map((picker) => ({
          username: picker.username,
          review: picker.review,
          favorites: (favorites.results || [])
            .filter((favorite) => favorite.userId === picker.userId)
            .map((favorite) => ({ spotifyId: favorite.spotifyId, name: favorite.name || "A hearted track" })),
        })),
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
