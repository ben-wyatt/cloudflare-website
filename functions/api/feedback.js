import { requireUser } from "../_shared/auth.js";
import {
  HttpError,
  assertSameOrigin,
  handleApiError,
  json,
  readJson,
  requireDb,
} from "../_shared/http.js";
import { RECORD_SEASON } from "../_shared/records-config.js";

export const MAX_FEEDBACK_LENGTH = 2000;
// Enough for anyone with things to say; a stuck key cannot fill the table.
const MAX_FEEDBACK_PER_SEASON = 50;

// The message to save, or an error for an empty or too-long one.
export function cleanFeedback(value) {
  const text = String(value ?? "").replace(/\r\n?/g, "\n").trim();
  if (!text) throw new HttpError("Write something first.", 400, "empty_feedback");
  if (text.length > MAX_FEEDBACK_LENGTH) {
    throw new HttpError(`Keep it under ${MAX_FEEDBACK_LENGTH.toLocaleString("en-US")} characters.`, 400, "feedback_too_long");
  }
  return text;
}

export async function onRequestPost({ request, env }) {
  try {
    assertSameOrigin(request);
    const user = await requireUser(env, request);
    const db = requireDb(env);
    const body = cleanFeedback((await readJson(request))?.body);
    const sent = await db.prepare(
      "SELECT COUNT(*) AS count FROM record_feedback WHERE user_id = ? AND season = ?",
    ).bind(user.id, RECORD_SEASON).first("count");
    if (Number(sent || 0) >= MAX_FEEDBACK_PER_SEASON) {
      throw new HttpError("That is a lot of feedback already. Text Ben the rest.", 429, "feedback_limit");
    }
    await db.prepare(
      `INSERT INTO record_feedback (id, user_id, group_id, season, body, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(crypto.randomUUID(), user.id, user.groupId || null, RECORD_SEASON, body, new Date().toISOString()).run();
    return json({ ok: true }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
