import { HttpError, handleApiError, json, requireDb } from "../_shared/http.js";
import { getPublicBallot } from "../_shared/public-ballot.js";

// Anyone with the link can read the ballot: no sign-in. A wrong link and a private ballot
// look the same.
export async function onRequestGet({ request, env }) {
  try {
    const token = new URL(request.url).searchParams.get("token");
    const ballot = await getPublicBallot(requireDb(env), token);
    if (!ballot) throw new HttpError("This ballot is not public.", 404, "not_found");
    return json(ballot, 200, { "x-robots-tag": "noindex, nofollow" });
  } catch (error) {
    return handleApiError(error);
  }
}
