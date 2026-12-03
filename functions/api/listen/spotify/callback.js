import { getCookie } from "../../../_shared/auth.js";
import { requireDb } from "../../../_shared/http.js";
import { requireListener, requirePlaylistManager } from "../../../_shared/listen.js";
import {
  STATE_COOKIE,
  exchangeCode,
  fetchSpotifyProfile,
  saveOwner,
  stateCookie,
} from "../../../_shared/spotify-owner.js";

function backToListen(request, outcome) {
  return new Response(null, {
    status: 302,
    headers: {
      location: `/records/listen/?spotify=${outcome}#playlists`,
      "set-cookie": stateCookie(request, "", 0),
      "cache-control": "no-store",
    },
  });
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  try {
    const user = await requireListener(env, request);
    requirePlaylistManager(user);
    const expected = getCookie(request, STATE_COOKIE);
    const state = url.searchParams.get("state");
    if (!expected || !state || state !== expected) return backToListen(request, "expired");
    if (url.searchParams.get("error")) return backToListen(request, "denied");
    const code = url.searchParams.get("code");
    if (!code) return backToListen(request, "failed");

    const token = await exchangeCode(env, request, code);
    const profile = await fetchSpotifyProfile(token.accessToken);
    if (!profile.spotifyUserId) return backToListen(request, "failed");
    await saveOwner(requireDb(env), env, { ...profile, token, connectedByUserId: user.id });
    return backToListen(request, "connected");
  } catch (error) {
    console.error("Spotify connection failed", error?.code || error?.message);
    return backToListen(request, "failed");
  }
}
