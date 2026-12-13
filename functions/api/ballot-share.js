import { requireUser } from "../_shared/auth.js";
import { isBallotClosed } from "../_shared/ballot-lock.js";
import {
  HttpError,
  assertSameOrigin,
  handleApiError,
  json,
  readJson,
  requireDb,
} from "../_shared/http.js";
import { getShareState, setShareState } from "../_shared/public-ballot.js";
import { RECORD_SEASON } from "../_shared/records-config.js";

// { shared, path }: the member's own public link, or no link while the ballot is private.
export async function onRequestGet({ request, env }) {
  try {
    const user = await requireUser(env, request);
    return json(await getShareState(requireDb(env), user.id));
  } catch (error) {
    return handleApiError(error);
  }
}

// { public: true } makes the ballot public; { public: false } makes it private again.
// Only a finished (closed) ballot with at least one album can be made public.
export async function onRequestPut({ request, env }) {
  try {
    assertSameOrigin(request);
    const user = await requireUser(env, request);
    const db = requireDb(env);
    const body = await readJson(request);
    if (typeof body?.public !== "boolean") {
      throw new HttpError("Say whether the ballot should be public.", 400, "invalid_share");
    }
    if (body.public) {
      if (!(await isBallotClosed(db, user))) {
        throw new HttpError("You can share a ballot once it is finished.", 409, "ballot_open");
      }
      const albums = await db.prepare(
        "SELECT COUNT(*) AS count FROM record_list_items WHERE user_id = ? AND season = ?",
      ).bind(user.id, RECORD_SEASON).first("count");
      if (!Number(albums || 0)) {
        throw new HttpError("There are no albums on this ballot to share.", 409, "ballot_empty");
      }
    }
    return json(await setShareState(db, user.id, body.public));
  } catch (error) {
    return handleApiError(error);
  }
}
