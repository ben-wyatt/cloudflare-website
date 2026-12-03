import { isRecordClubOwner } from "../../../_shared/auth.js";
import { handleApiError, json, requireDb } from "../../../_shared/http.js";
import { canSeePickers, describePlaylists, loadPlaylistSource, requireListener } from "../../../_shared/listen.js";
import { loadOwner, ownerPlaylistsConfigured } from "../../../_shared/spotify-owner.js";

export async function onRequestGet({ request, env }) {
  try {
    const user = await requireListener(env, request);
    const db = requireDb(env);
    const [source, owner, unlocked] = await Promise.all([
      loadPlaylistSource(db, user),
      loadOwner(db),
      canSeePickers(db, user),
    ]);
    const playlists = describePlaylists(source, owner?.spotifyUserId || null);
    const friendsLocked = !unlocked;
    if (friendsLocked) playlists.friends = [];

    if (isRecordClubOwner(user)) {
      return json({
        groupName: source.groupName,
        spotify: {
          configured: ownerPlaylistsConfigured(env),
          connected: Boolean(owner),
          displayName: owner?.displayName || null,
        },
        friendsLocked,
        ...playlists,
      });
    }

    // Members get only playlists that exist on Spotify, without sync details.
    const onSpotify = (tapes) => tapes
      .filter((tape) => tape.spotifyPlaylistId)
      .map(({ status, ...tape }) => tape);
    return json({
      groupName: source.groupName,
      friendsLocked,
      mixtapes: onSpotify(playlists.mixtapes),
      friends: onSpotify(playlists.friends),
      retired: [],
    });
  } catch (error) {
    return handleApiError(error);
  }
}
