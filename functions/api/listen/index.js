import { isRecordClubOwner } from "../../_shared/auth.js";
import { handleApiError, json, requireDb } from "../../_shared/http.js";
import { loadAlbumShelf, requireListener, summarizeShelf } from "../../_shared/listen.js";
import { RECORD_SEASON } from "../../_shared/records-config.js";

export async function onRequestGet({ request, env }) {
  try {
    const user = await requireListener(env, request);
    const shelf = await loadAlbumShelf(requireDb(env), user);
    return json({
      season: RECORD_SEASON,
      user: { username: user.username },
      canManage: isRecordClubOwner(user),
      ...summarizeShelf(shelf),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
