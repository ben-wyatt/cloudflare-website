import { handleApiError, json, requireDb } from "../../../_shared/http.js";
import { describePlaylists, loadPlaylistSource, requireListener } from "../../../_shared/listen.js";
import { loadOwner, ownerPlaylistsConfigured } from "../../../_shared/spotify-owner.js";

export async function onRequestGet({ request, env }) {
  try {
    const user = await requireListener(env, request);
    const db = requireDb(env);
    const [source, owner] = await Promise.all([loadPlaylistSource(db, user), loadOwner(db)]);
    return json({
      groupName: source.groupName,
      spotify: {
        configured: ownerPlaylistsConfigured(env),
        connected: Boolean(owner),
        displayName: owner?.displayName || null,
      },
      ...describePlaylists(source, owner?.spotifyUserId || null),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
