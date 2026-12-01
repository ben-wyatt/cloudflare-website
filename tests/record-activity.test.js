import assert from "node:assert/strict";
import test from "node:test";

import { onRequestGet } from "../functions/api/activity.js";
import { activitySince, buildActivity, canSeeActivity, recordVisit, SITTING_GAP_MS } from "../functions/_shared/record-activity.js";
import { onRequest } from "../functions/records/_middleware.js";

const ben = { id: "u-ben", username: "ben", groupId: "badabing" };
const benDev = { id: "u-dev", username: "ben_dev", groupId: "development" };
const friend = { id: "u1", username: "alex", groupId: "badabing" };

// A database that signs in `user` and answers nothing else.
function sessionDb(user) {
  return {
    prepare() {
      return { bind() { return this; }, async first() { return user; } };
    },
    async batch() {
      throw new Error("no data for this visitor");
    },
  };
}

async function visitPage(path, user) {
  const response = await onRequest({
    request: new Request(`https://ben-wyatt.com${path}`, { headers: user ? { cookie: "record_session=token" } : {} }),
    env: { DB: sessionDb(user), RECORD_CLUB_OPENS_AT: new Date(Date.now() - 1000).toISOString() },
    next: async () => new Response("the activity page", { headers: { "content-type": "text/html" } }),
  });
  return { status: response.status, body: await response.text(), cache: response.headers.get("cache-control") };
}

test("only ben sees the activity page and its API; everyone else gets a 404", async () => {
  assert.equal(canSeeActivity(ben), true);
  assert.equal(canSeeActivity({ ...ben, username: " Ben " }), true);
  for (const user of [benDev, friend, null]) {
    assert.equal(canSeeActivity(user), false);
    for (const path of ["/records/activity/", "/records/activity", "/records/activity/index.html"]) {
      const page = await visitPage(path, user);
      assert.equal(page.status, 404, `${path} for ${user?.username || "signed out"}`);
      assert.equal(page.body, "Not found.");
    }
    const api = await onRequestGet({
      request: new Request("https://ben-wyatt.com/api/activity", { headers: user ? { cookie: "record_session=token" } : {} }),
      env: { DB: sessionDb(user) },
    });
    assert.equal(api.status, 404);
  }
  const page = await visitPage("/records/activity/", ben);
  assert.equal(page.status, 200);
  assert.equal(page.body, "the activity page");
  assert.equal(page.cache, "private, no-store");
});

test("the day starts where the page says, within a week, else 24 hours ago", () => {
  const now = Date.parse("2026-12-01T16:00:00.000Z");
  assert.equal(activitySince("2026-12-01T05:00:00.000Z", now), "2026-12-01T05:00:00.000Z");
  for (const bad of ["", "nonsense", "2026-12-02T00:00:00Z", "2026-11-01T00:00:00Z"]) {
    assert.equal(activitySince(bad, now), "2026-11-30T16:00:00.000Z");
  }
});

test("plays become per-person totals, unlock state and sittings in the feed", () => {
  const at = (minutes) => new Date(Date.parse("2026-12-01T15:00:00.000Z") + minutes * 60_000).toISOString();
  const now = Date.parse(at(62));
  const activity = buildActivity({
    users: [
      { id: "e", username: "eman", groupId: "badabing", groupName: "Badabing" },
      { id: "c", username: "claire", groupId: "badabing", groupName: "Badabing" },
      { id: "k", username: "karin", groupId: "wyatt-fam", groupName: "Wyatt Family" },
    ],
    plays: [
      { userId: "e", game: "who-picked-it", rounds: 10, today: 10, last: at(60) },
      { userId: "c", game: "flip-side", rounds: 3, today: 0, last: "2026-11-28T12:00:00.000Z" },
      { userId: "ghost", game: "flip-side", rounds: 5, today: 5, last: at(1) },
    ],
    events: [
      { userId: "e", kind: "start", game: "who-picked-it", at: at(0) },
      { userId: "e", kind: "finish", game: "who-picked-it", at: at(2) },
      { userId: "e", kind: "finish", game: "who-picked-it", at: at(15) },
      // A long break starts a new sitting; a slow round still finishes in it.
      { userId: "e", kind: "start", game: "who-picked-it", at: at(15 + SITTING_GAP_MS / 60_000 + 1) },
      { userId: "e", kind: "finish", game: "who-picked-it", at: at(60) },
      // A finish with no start in the window, long after: its own sitting.
      { userId: "c", kind: "finish", game: "flip-side", at: at(-300) },
      { userId: "c", kind: "sign-in", game: null, at: at(30) },
      { userId: "c", kind: "start", game: "flip-side", at: at(31) },
      // Visits: eman opens Liner Notes twice in a sitting, karin is dealt two Crates puzzles.
      { userId: "e", kind: "visit", game: "liner-notes", at: at(61) },
      { userId: "e", kind: "visit", game: "liner-notes", at: at(61.5) },
      { userId: "k", kind: "visit", game: "crates", at: at(40) },
      { userId: "k", kind: "visit", game: "crates", at: at(44) },
    ],
    visits: [
      { userId: "e", page: "liner-notes", visits: 2, today: 2, first: at(61), last: at(61.5) },
      { userId: "k", page: "crates", visits: 2, today: 2, first: at(40), last: at(44) },
    ],
    lastActive: [{ userId: "c", at: at(31) }],
    groupPicks: [{ groupId: "badabing", pickers: 14 }],
  }, { since: at(-600), now });

  assert.deepEqual(activity.people.map((person) => person.username), ["eman", "claire", "karin"]);
  const [eman, claire, karin] = activity.people;
  assert.equal(eman.unlocked, true);
  assert.equal(eman.lastActive, at(61.5));
  assert.equal(eman.seenLinerNotes, true);
  assert.equal(claire.rounds, 3);
  assert.equal(claire.unlocked, false);
  assert.equal(claire.lastActive, at(31));
  assert.equal(karin.noGames, true);
  assert.equal(karin.seenLinerNotes, false);
  assert.equal(karin.lastActive, at(44));
  // karin played Crates today, which counts as playing but not as rounds.
  assert.deepEqual(activity.totals, { people: 3, playedToday: 2, roundsToday: 10, unlocked: 1, seenLinerNotes: 1, activeNow: 1 });

  assert.deepEqual(activity.feed.map((item) => [item.username, item.kind, item.finished ?? item.visits ?? null, item.from, item.to]), [
    ["eman", "visit", 2, at(61), at(61.5)],
    ["eman", "play", 1, at(36), at(60)],
    ["karin", "visit", 2, at(40), at(44)],
    ["claire", "play", 0, at(31), at(31)],
    ["claire", "sign-in", null, at(30), at(30)],
    ["eman", "play", 2, at(0), at(15)],
    ["claire", "play", 1, at(-300), at(-300)],
  ]);
});

test("a visit is saved after the response, merged with a repeat, and never breaks the page", async () => {
  const calls = [];
  const db = {
    prepare(sql) {
      return { bind(...args) { calls.push({ sql, args }); return this; }, async run() { return { success: true }; } };
    },
  };
  const waited = [];
  const now = Date.parse("2026-12-01T17:00:00.000Z");
  await recordVisit({ db, user: { id: "e" }, page: "liner-notes", context: { waitUntil: (promise) => waited.push(promise) }, now });
  assert.equal(waited.length, 1);
  assert.match(calls[0].sql, /INSERT INTO record_page_visits[\s\S]*WHERE NOT EXISTS/);
  assert.deepEqual(calls[0].args, ["e", "liner-notes", "2026-12-01T17:00:00.000Z", "2026-12-01T16:58:00.000Z"]);
  await recordVisit({ db, user: { id: "e" }, page: "crates", now });
  assert.equal(calls[1].args[3], "2026-12-01T16:59:55.000Z");

  // Unknown pages and signed-out users write nothing; a failing database is swallowed.
  assert.equal(recordVisit({ db, user: { id: "e" }, page: "ballot", now }), null);
  assert.equal(recordVisit({ db, user: null, page: "crates", now }), null);
  const broken = { prepare() { throw new Error("no such table: record_page_visits"); } };
  const warn = console.warn;
  console.warn = () => {};
  try {
    await recordVisit({ db: broken, user: { id: "e" }, page: "mixtapes", now });
  } finally {
    console.warn = warn;
  }
  assert.equal(calls.length, 2);
});
