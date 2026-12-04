import { isRecordClubOwner } from "../../_shared/auth.js";
import { handleApiError, json, requireDb } from "../../_shared/http.js";
import { loadAlbumShelf, requireListener, summarizeShelf } from "../../_shared/listen.js";
import { getWrappedUnlock } from "../../_shared/record-access.js";
import { recordVisit } from "../../_shared/record-activity.js";
import { RECORD_SEASON } from "../../_shared/records-config.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    const user = await requireListener(env, request);
    const db = requireDb(env);
    recordVisit({ db, user, page: "listen", context });
    const [shelf, unlock] = await Promise.all([loadAlbumShelf(db, user), getWrappedUnlock(db, user)]);
    return json({
      season: RECORD_SEASON,
      user: { username: user.username },
      canManage: isRecordClubOwner(user),
      unlock: { unlocked: unlock.unlocked, remaining: Math.max(0, unlock.required - unlock.played) },
      ...summarizeShelf(shelf, { showPickers: unlock.unlocked }),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
