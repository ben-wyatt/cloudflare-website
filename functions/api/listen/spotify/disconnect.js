import { assertSameOrigin, handleApiError, json, requireDb } from "../../../_shared/http.js";
import { requireListener, requirePlaylistManager } from "../../../_shared/listen.js";
import { deleteOwner } from "../../../_shared/spotify-owner.js";

// Forgets the saved Spotify sign-in. The playlists stay on Spotify.
export async function onRequestPost({ request, env }) {
  try {
    assertSameOrigin(request);
    const user = await requireListener(env, request);
    requirePlaylistManager(user);
    await deleteOwner(requireDb(env));
    return json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
