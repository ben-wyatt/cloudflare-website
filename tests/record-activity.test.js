import assert from "node:assert/strict";
import test from "node:test";

import { onRequestGet } from "../functions/api/activity.js";
import { activitySince, buildActivity, canSeeActivity, SITTING_GAP_MS } from "../functions/_shared/record-activity.js";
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
    ],
    lastActive: [{ userId: "c", at: at(31) }],
    groupPicks: [{ groupId: "badabing", pickers: 14 }],
  }, { since: at(-600), now });

  assert.deepEqual(activity.people.map((person) => person.username), ["eman", "claire", "karin"]);
  const [eman, claire, karin] = activity.people;
  assert.equal(eman.unlocked, true);
  assert.equal(eman.lastActive, at(60));
  assert.equal(claire.rounds, 3);
  assert.equal(claire.unlocked, false);
  assert.equal(claire.lastActive, at(31));
  assert.equal(karin.noGames, true);
  assert.deepEqual(activity.totals, { people: 3, playedToday: 1, roundsToday: 10, unlocked: 1, activeNow: 1 });

  assert.deepEqual(activity.feed.map((item) => [item.username, item.kind, item.finished ?? null, item.from, item.to]), [
    ["eman", "play", 1, at(36), at(60)],
    ["claire", "play", 0, at(31), at(31)],
    ["claire", "sign-in", null, at(30), at(30)],
    ["eman", "play", 2, at(0), at(15)],
    ["claire", "play", 1, at(-300), at(-300)],
  ]);
});
