import { HttpError, assertSameOrigin, handleApiError, json, readJson, requireDb } from "../../_shared/http.js";
import { canSeePickers, isSpotifyId, loadAlbumShelf, requireListener, summarizeShelf } from "../../_shared/listen.js";

export async function onRequestPost({ request, env }) {
  try {
    assertSameOrigin(request);
    const user = await requireListener(env, request);
    const body = await readJson(request);
    const albumId = String(body?.albumId || "");
    if (!isSpotifyId(albumId) || typeof body?.heard !== "boolean") {
      throw new HttpError("Send an album and whether you heard it.", 400, "invalid_heard");
    }

    const db = requireDb(env);
    const shelf = await loadAlbumShelf(db, user);
    // Only records on this group's lists can be marked.
    if (!shelf.albums.has(albumId)) throw new HttpError("That record is not on your group's lists.", 404, "album_not_found");

    if (body.heard) {
      await db.prepare(
        `INSERT OR IGNORE INTO record_heard_albums (user_id, spotify_album_id, created_at)
         VALUES (?, ?, ?)`,
      ).bind(user.id, albumId, new Date().toISOString()).run();
    } else {
      await db.prepare("DELETE FROM record_heard_albums WHERE user_id = ? AND spotify_album_id = ?")
        .bind(user.id, albumId).run();
    }

    const [updated, showPickers] = await Promise.all([loadAlbumShelf(db, user), canSeePickers(db, user)]);
    return json({ albumId, heard: body.heard, ...summarizeShelf(updated, { showPickers }) });
  } catch (error) {
    return handleApiError(error);
  }
}
