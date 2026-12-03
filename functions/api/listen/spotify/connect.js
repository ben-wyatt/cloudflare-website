import { handleApiError } from "../../../_shared/http.js";
import { requireListener, requirePlaylistManager } from "../../../_shared/listen.js";
import { authorizeUrl, newState, ownerPlaylistsConfigured, stateCookie } from "../../../_shared/spotify-owner.js";

export async function onRequestGet({ request, env }) {
  try {
    const user = await requireListener(env, request);
    requirePlaylistManager(user);
    if (!ownerPlaylistsConfigured(env)) {
      return new Response(null, { status: 302, headers: { location: "/records/listen/?spotify=setup#playlists" } });
    }
    const state = newState();
    return new Response(null, {
      status: 302,
      headers: {
        location: authorizeUrl(env, request, state),
        "set-cookie": stateCookie(request, state),
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
