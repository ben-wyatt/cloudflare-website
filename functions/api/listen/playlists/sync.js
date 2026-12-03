import { HttpError, assertSameOrigin, handleApiError, json, readJson, requireDb } from "../../../_shared/http.js";
import { requireListener, requirePlaylistManager, syncPlaylist } from "../../../_shared/listen.js";

// Syncs one playlist per request so each call stays well inside Cloudflare's
// subrequest limit; the page walks through the list.
export async function onRequestPost({ request, env }) {
  try {
    assertSameOrigin(request);
    const user = await requireListener(env, request);
    requirePlaylistManager(user);
    const body = await readJson(request);
    const key = String(body?.key || "");
    if (!/^(mixtape:\d{1,3}|friend:[A-Za-z0-9_-]{1,64})$/.test(key)) {
      throw new HttpError("Choose a playlist to update.", 400, "invalid_playlist");
    }
    return json(await syncPlaylist(requireDb(env), env, user, key));
  } catch (error) {
    return handleApiError(error);
  }
}
