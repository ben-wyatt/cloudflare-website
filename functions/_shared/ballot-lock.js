import { RECORD_SEASON } from "./records-config.js";

// Ballots close when the season leaves "open" or its locks_at time passes.
export async function isBallotClosed(db, user) {
  if (!user.groupId) return false;
  const season = await db.prepare(
    `SELECT status, locks_at AS locksAt
     FROM record_group_seasons
     WHERE group_id = ? AND season = ?`,
  ).bind(user.groupId, RECORD_SEASON).first();
  if (!season) return false;
  return (season.status && season.status !== "open")
    || Boolean(season.locksAt && Date.parse(season.locksAt) <= Date.now());
}
