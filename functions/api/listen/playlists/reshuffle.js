import { assertSameOrigin, handleApiError, json, requireDb } from "../../../_shared/http.js";
import { requireListener, requirePlaylistManager, reshuffle } from "../../../_shared/listen.js";

export async function onRequestPost({ request, env }) {
  try {
    assertSameOrigin(request);
    const user = await requireListener(env, request);
    requirePlaylistManager(user);
    await reshuffle(requireDb(env), user.groupId);
    return json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
