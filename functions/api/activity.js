import { getSessionUser } from "../_shared/auth.js";
import { HttpError, handleApiError, json, requireDb } from "../_shared/http.js";
import { activitySince, canSeeActivity, loadActivity } from "../_shared/record-activity.js";

// The owner's live view of who is playing. Any other visitor, signed in or not, gets a 404.
export async function onRequestGet({ request, env }) {
  try {
    const user = await getSessionUser(env, request);
    if (!canSeeActivity(user)) throw new HttpError("Not found.", 404, "not_found");
    const now = Date.now();
    const since = activitySince(new URL(request.url).searchParams.get("since"), now);
    return json(await loadActivity(requireDb(env), { since, now }));
  } catch (error) {
    return handleApiError(error);
  }
}
