// The Spotify account that owns Record Club playlists. Its owner signs in once;
// members only open the playlist links, so Spotify's Development Mode user cap
// does not apply to them.
//
// Setup: the SPOTIFY_TOKEN_KEY secret (openssl rand -base64 32), and
// https://ben-wyatt.com/api/listen/spotify/callback in the Spotify developer
// app's Redirect URIs (http://127.0.0.1:8788/api/listen/spotify/callback for
// local work). The connecting account must have Premium and own the app.
import { HttpError } from "./http.js";

export const SPOTIFY_OWNER_SCOPE = "playlist-modify-private playlist-modify-public";
export const STATE_COOKIE = "record_spotify_state";
const STATE_PATH = "/api/listen/spotify/";
const TOKEN_CONTEXT = new TextEncoder().encode("record-club-spotify-owner");
const MAX_ITEMS_PER_REQUEST = 100;

function clientConfig(env) {
  if (!env.SPOTIFY_CLIENT_ID || !env.SPOTIFY_CLIENT_SECRET) {
    throw new HttpError("Spotify is not configured yet.", 503, "spotify_not_configured");
  }
  return { clientId: env.SPOTIFY_CLIENT_ID, clientSecret: env.SPOTIFY_CLIENT_SECRET };
}

function decodeBase64(value) {
  try {
    return Uint8Array.from(atob(String(value || "")), (character) => character.charCodeAt(0));
  } catch {
    return new Uint8Array();
  }
}

function encodeBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function ownerPlaylistsConfigured(env) {
  return Boolean(env.SPOTIFY_CLIENT_ID && env.SPOTIFY_CLIENT_SECRET && decodeBase64(env.SPOTIFY_TOKEN_KEY).length === 32);
}

async function tokenKey(env) {
  const bytes = decodeBase64(env.SPOTIFY_TOKEN_KEY);
  if (bytes.length !== 32) {
    throw new HttpError("Spotify playlists are not configured yet.", 503, "spotify_token_key_missing");
  }
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptToken(env, record) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: TOKEN_CONTEXT },
    await tokenKey(env),
    new TextEncoder().encode(JSON.stringify(record)),
  );
  return encodeBase64(new Uint8Array([...iv, ...new Uint8Array(ciphertext)]));
}

export async function decryptToken(env, cipher) {
  const bytes = decodeBase64(cipher);
  try {
    const clear = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes.slice(0, 12), additionalData: TOKEN_CONTEXT },
      await tokenKey(env),
      bytes.slice(12),
    );
    return JSON.parse(new TextDecoder().decode(clear));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError("The saved Spotify sign-in can't be read. Reconnect Spotify.", 409, "spotify_reconnect");
  }
}

export function callbackUrl(request) {
  return new URL("/api/listen/spotify/callback", request.url).toString();
}

export function newState() {
  return encodeBase64(crypto.getRandomValues(new Uint8Array(24))).replace(/[+/=]/g, "");
}

export function stateCookie(request, value, maxAge = 600) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${STATE_COOKIE}=${value}; Path=${STATE_PATH}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function authorizeUrl(env, request, state) {
  const { clientId } = clientConfig(env);
  const url = new URL("https://accounts.spotify.com/authorize");
  url.search = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: callbackUrl(request),
    scope: SPOTIFY_OWNER_SCOPE,
    state,
    show_dialog: "true",
  }).toString();
  return url.toString();
}

async function requestToken(env, params, fetchImpl = fetch) {
  const { clientId, clientSecret } = clientConfig(env);
  return fetchImpl("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(params),
  });
}

export async function exchangeCode(env, request, code, fetchImpl = fetch) {
  const response = await requestToken(env, {
    grant_type: "authorization_code",
    code,
    redirect_uri: callbackUrl(request),
  }, fetchImpl);
  if (!response.ok) throw new HttpError("Spotify did not accept the sign-in.", 502, "spotify_auth_failed");
  const token = await response.json();
  if (!token.refresh_token) throw new HttpError("Spotify did not return a lasting sign-in.", 502, "spotify_auth_failed");
  return {
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    expiresAt: Date.now() + Number(token.expires_in || 3600) * 1000,
  };
}

export async function fetchSpotifyProfile(accessToken, fetchImpl = fetch) {
  const response = await fetchImpl("https://api.spotify.com/v1/me", {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) throw new HttpError("Spotify did not share the account profile.", 502, "spotify_auth_failed");
  const profile = await response.json();
  return { spotifyUserId: String(profile.id || ""), displayName: profile.display_name || profile.id || "" };
}

export async function saveOwner(db, env, { spotifyUserId, displayName, token, connectedByUserId }) {
  const now = new Date().toISOString();
  await db.prepare(
    `INSERT INTO record_spotify_owner
       (id, spotify_user_id, display_name, token_cipher, connected_by_user_id, created_at, updated_at)
     VALUES ('owner', ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       spotify_user_id = excluded.spotify_user_id,
       display_name = excluded.display_name,
       token_cipher = excluded.token_cipher,
       connected_by_user_id = excluded.connected_by_user_id,
       updated_at = excluded.updated_at`,
  ).bind(spotifyUserId, displayName, await encryptToken(env, token), connectedByUserId, now, now).run();
}

export async function loadOwner(db) {
  return db.prepare(
    `SELECT spotify_user_id AS spotifyUserId, display_name AS displayName, token_cipher AS tokenCipher
     FROM record_spotify_owner WHERE id = 'owner'`,
  ).first();
}

export async function deleteOwner(db) {
  await db.prepare("DELETE FROM record_spotify_owner WHERE id = 'owner'").run();
}

// Returns a fresh access token, refreshing and re-saving it when it is close
// to expiring. Spotify may rotate the refresh token; keep the newest one.
export async function ownerAccess(db, env, fetchImpl = fetch) {
  const owner = await loadOwner(db);
  if (!owner) throw new HttpError("Connect Spotify first.", 409, "spotify_not_connected");
  const token = await decryptToken(env, owner.tokenCipher);
  if (token.expiresAt > Date.now() + 60_000) {
    return { spotifyUserId: owner.spotifyUserId, displayName: owner.displayName, accessToken: token.accessToken };
  }

  const response = await requestToken(env, { grant_type: "refresh_token", refresh_token: token.refreshToken }, fetchImpl);
  if (response.status === 400 || response.status === 401) {
    throw new HttpError("The Spotify sign-in has expired. Reconnect Spotify.", 409, "spotify_reconnect");
  }
  if (!response.ok) throw new HttpError("Spotify could not refresh the sign-in.", 502, "spotify_auth_failed");
  const refreshed = await response.json();
  const next = {
    accessToken: refreshed.access_token,
    refreshToken: refreshed.refresh_token || token.refreshToken,
    expiresAt: Date.now() + Number(refreshed.expires_in || 3600) * 1000,
  };
  await db.prepare("UPDATE record_spotify_owner SET token_cipher = ?, updated_at = ? WHERE id = 'owner'")
    .bind(await encryptToken(env, next), new Date().toISOString()).run();
  return { spotifyUserId: owner.spotifyUserId, displayName: owner.displayName, accessToken: next.accessToken };
}

export function createSpotifyClient(accessToken, fetchImpl = fetch) {
  return async function call(method, path, body) {
    const response = await fetchImpl(`https://api.spotify.com/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${accessToken}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 429) {
      throw new HttpError("Spotify is busy. Wait a moment and try again.", 429, "spotify_rate_limited");
    }
    if (response.status === 401) {
      throw new HttpError("The Spotify sign-in has expired. Reconnect Spotify.", 409, "spotify_reconnect");
    }
    if (response.status === 403) {
      throw new HttpError(
        "Spotify refused the change. Reconnect Spotify with the account that owns the developer app.",
        409,
        "spotify_forbidden",
      );
    }
    if (response.status === 404) throw new HttpError("Spotify could not find that playlist.", 404, "spotify_item_missing");
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}));
      console.error("Spotify request failed", method, path.split("?")[0], response.status, detail?.error?.message);
      throw new HttpError("Spotify could not complete that change.", 502, "spotify_request_failed");
    }
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  };
}

// Spotify takes at most 100 items per request: replace with the first 100,
// then append the rest in order. An empty list clears the playlist.
export async function replacePlaylistItems(call, playlistId, trackIds) {
  const path = `/playlists/${encodeURIComponent(playlistId)}/items`;
  const uris = trackIds.map((id) => `spotify:track:${id}`);
  await call("PUT", path, { uris: uris.slice(0, MAX_ITEMS_PER_REQUEST) });
  for (let offset = MAX_ITEMS_PER_REQUEST; offset < uris.length; offset += MAX_ITEMS_PER_REQUEST) {
    await call("POST", path, { uris: uris.slice(offset, offset + MAX_ITEMS_PER_REQUEST) });
  }
}
