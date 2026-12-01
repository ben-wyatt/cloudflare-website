// Who has been playing Record Club, for the owner's live activity page (/records/activity/).
// Only the account named ACTIVITY_VIEWER can open the page or its API; everyone else gets a 404.
import { normalizeUsername } from "./auth.js";
import { RECORD_SEASON, WRAPPED_UNLOCK_ROUNDS } from "./records-config.js";

export const ACTIVITY_PATH = "/records/activity/";
export const ACTIVITY_VIEWER = "ben";
// Rounds with gaps shorter than this are one sitting in the feed.
export const SITTING_GAP_MS = 20 * 60 * 1000;
const LONGEST_ROUND_MS = 3 * 60 * 60 * 1000;
const FEED_LENGTH = 40;

export function canSeeActivity(user) {
  return normalizeUsername(user?.username) === ACTIVITY_VIEWER;
}

// The start of the reader's day, sent by the page; else the last 24 hours.
export function activitySince(value, now = Date.now()) {
  const time = Date.parse(String(value || ""));
  if (Number.isFinite(time) && time <= now && now - time <= 7 * 24 * 60 * 60 * 1000) return new Date(time).toISOString();
  return new Date(now - 24 * 60 * 60 * 1000).toISOString();
}

const latest = (...values) => values.filter(Boolean).sort().at(-1) || null;

// Turn the query rows into the page's people, totals and feed.
export function buildActivity({ users = [], plays = [], events = [], lastActive = [], groupPicks = [] }, { since, now = Date.now() }) {
  const picksByGroup = new Map(groupPicks.map((row) => [row.groupId, Number(row.pickers || 0)]));
  const activeById = new Map(lastActive.map((row) => [row.userId, row.at]));
  const people = new Map(users.map((user) => [user.id, {
    username: user.username,
    group: user.groupName || user.groupId,
    groupId: user.groupId,
    rounds: 0,
    today: 0,
    games: {},
    lastActive: activeById.get(user.id) || null,
    noGames: (picksByGroup.get(user.groupId) || 0) === 0,
  }]));

  for (const row of plays) {
    const person = people.get(row.userId);
    if (!person) continue;
    const rounds = Number(row.rounds || 0);
    person.rounds += rounds;
    person.today += Number(row.today || 0);
    person.games[row.game] = rounds;
    person.lastActive = latest(person.lastActive, row.last);
  }

  // Round starts and finishes become sittings: one line per person and game, from first to last.
  const sittings = [];
  const open = new Map();
  const single = [];
  for (const event of [...events].sort((a, b) => String(a.at).localeCompare(String(b.at)))) {
    const person = people.get(event.userId);
    if (!person) continue;
    if (event.kind !== "start" && event.kind !== "finish") {
      single.push({ kind: event.kind, username: person.username, from: event.at, to: event.at, detail: event.detail || null });
      continue;
    }
    const key = `${event.userId}|${event.game}`;
    const current = open.get(key);
    const gap = current ? Date.parse(event.at) - Date.parse(current.to) : Infinity;
    // A finish belongs with the start of its round, however long the round took.
    const finishesOpenRound = current && event.kind === "finish" && current.started > current.finished
      && gap <= LONGEST_ROUND_MS;
    if (current && (gap <= SITTING_GAP_MS || finishesOpenRound)) {
      current.to = event.at;
      if (event.kind === "finish") current.finished += 1;
      else current.started += 1;
    } else {
      const sitting = { kind: "play", username: person.username, game: event.game, from: event.at, to: event.at,
        started: event.kind === "start" ? 1 : 0, finished: event.kind === "finish" ? 1 : 0 };
      sittings.push(sitting);
      open.set(key, sitting);
    }
  }

  const list = [...people.values()].map(({ groupId, ...person }) => ({
    ...person,
    unlocked: person.rounds >= WRAPPED_UNLOCK_ROUNDS,
  })).sort((a, b) => b.today - a.today || b.rounds - a.rounds
    || String(b.lastActive || "").localeCompare(String(a.lastActive || "")) || a.username.localeCompare(b.username));

  const fiveMinutesAgo = new Date(now - 5 * 60 * 1000).toISOString();
  return {
    generatedAt: new Date(now).toISOString(),
    since,
    season: RECORD_SEASON,
    unlockRounds: WRAPPED_UNLOCK_ROUNDS,
    totals: {
      people: list.length,
      playedToday: list.filter((person) => person.today > 0).length,
      roundsToday: list.reduce((sum, person) => sum + person.today, 0),
      unlocked: list.filter((person) => person.unlocked).length,
      activeNow: list.filter((person) => person.lastActive && person.lastActive >= fiveMinutesAgo).length,
    },
    people: list,
    feed: [...sittings, ...single].sort((a, b) => String(b.to).localeCompare(String(a.to))).slice(0, FEED_LENGTH),
  };
}

// What happened since the start of the day: [kind, game, SQL with userId, at and detail].
// D1 allows only a few terms in one compound SELECT, so each source is its own query.
const EVENT_QUERIES = [
  ["start", "who-picked-it", "SELECT player_user_id AS userId, created_at AS at FROM record_game_rounds WHERE created_at >= ?"],
  ["start", "match-the-record", "SELECT player_user_id AS userId, created_at AS at FROM record_match_rounds WHERE created_at >= ?"],
  ["start", "flip-side", "SELECT player_user_id AS userId, created_at AS at FROM record_question_rounds WHERE created_at >= ?"],
  ["finish", null, "SELECT player_user_id AS userId, game, finished_at AS at FROM record_game_plays WHERE finished_at >= ?"],
  ["sign-in", null, "SELECT user_id AS userId, created_at AS at FROM record_sessions WHERE created_at >= ?"],
  ["feedback", null, "SELECT user_id AS userId, created_at AS at, body AS detail FROM record_feedback WHERE created_at >= ?"],
];

// The latest thing each person did, from every table that records a visit.
const LAST_ACTIVE_QUERIES = [
  "SELECT player_user_id AS userId, MAX(created_at) AS at FROM record_game_rounds GROUP BY player_user_id",
  `SELECT r.player_user_id AS userId, MAX(g.created_at) AS at FROM record_game_guesses g
     JOIN record_game_rounds r ON r.id = g.round_id GROUP BY r.player_user_id`,
  "SELECT player_user_id AS userId, MAX(COALESCE(completed_at, created_at)) AS at FROM record_match_rounds GROUP BY player_user_id",
  "SELECT player_user_id AS userId, MAX(created_at) AS at FROM record_question_rounds GROUP BY player_user_id",
  `SELECT r.player_user_id AS userId, MAX(t.created_at) AS at FROM record_question_turns t
     JOIN record_question_rounds r ON r.id = t.round_id GROUP BY r.player_user_id`,
  "SELECT player_user_id AS userId, MAX(finished_at) AS at FROM record_game_plays GROUP BY player_user_id",
  "SELECT user_id AS userId, MAX(created_at) AS at FROM record_sessions GROUP BY user_id",
  "SELECT user_id AS userId, MAX(created_at) AS at FROM record_feedback GROUP BY user_id",
  "SELECT user_id AS userId, MAX(updated_at) AS at FROM record_list_items GROUP BY user_id",
];

// Everything the page shows, in one batch. The development group's test accounts are left out:
// they are not in `users`, so buildActivity drops their rows.
export async function loadActivity(db, { since, now = Date.now() }) {
  const [users, plays, groupPicks, ...rest] = await db.batch([
    db.prepare(
      `SELECT u.id, u.username, u.group_id AS groupId, g.name AS groupName
       FROM record_users u LEFT JOIN record_groups g ON g.id = u.group_id
       WHERE u.group_id IS NOT NULL AND u.group_id <> 'development'`,
    ),
    db.prepare(
      `SELECT player_user_id AS userId, game, COUNT(*) AS rounds,
         SUM(CASE WHEN finished_at >= ? THEN 1 ELSE 0 END) AS today, MAX(finished_at) AS last
       FROM record_game_plays WHERE season = ?
       GROUP BY player_user_id, game`,
    ).bind(since, RECORD_SEASON),
    db.prepare(
      `SELECT u.group_id AS groupId, COUNT(DISTINCT li.user_id) AS pickers
       FROM record_list_items li JOIN record_users u ON u.id = li.user_id
       WHERE li.season = ? GROUP BY u.group_id`,
    ).bind(RECORD_SEASON),
    ...EVENT_QUERIES.map(([, , sql]) => db.prepare(sql).bind(since)),
    ...LAST_ACTIVE_QUERIES.map((sql) => db.prepare(sql)),
  ]);
  const rows = (result) => result?.results || [];
  const events = EVENT_QUERIES.flatMap(([kind, game], index) => rows(rest[index])
    .map((row) => ({ userId: row.userId, kind, game: game || row.game || null, at: row.at, detail: row.detail || null })));
  const latestByUser = new Map();
  for (const row of rest.slice(EVENT_QUERIES.length).flatMap(rows)) {
    if (row.at) latestByUser.set(row.userId, latest(latestByUser.get(row.userId), row.at));
  }
  return buildActivity({
    users: rows(users),
    plays: rows(plays),
    events,
    lastActive: [...latestByUser].map(([userId, at]) => ({ userId, at })),
    groupPicks: rows(groupPicks),
  }, { since, now });
}
