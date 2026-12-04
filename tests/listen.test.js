import assert from "node:assert/strict";
import test from "node:test";

import {
  buildPlaylistPlan,
  chooseSpin,
  describePlaylists,
  seededOrder,
  splitIntoVolumes,
} from "../functions/_shared/listen.js";
import { decryptToken, encryptToken, replacePlaylistItems } from "../functions/_shared/spotify-owner.js";
import { onRequestGet as getSpin } from "../functions/api/listen/spin.js";
import { onRequestPost as postHeard } from "../functions/api/listen/heard.js";
import { onRequestPost as postSync } from "../functions/api/listen/playlists/sync.js";

const trackId = (number) => `track${String(number).padStart(17, "0")}`;

function sessionDb(user, handlers = {}) {
  const queries = [];
  return {
    queries,
    prepare(sql) {
      const query = {
        sql,
        values: [],
        bind(...values) { this.values = values; return this; },
        async first() { return /record_sessions/.test(sql) ? user : handlers.first?.(sql, this.values) ?? null; },
        async all() { return { results: handlers.all?.(sql, this.values) || [] }; },
        async run() { return { success: true }; },
      };
      queries.push(query);
      return query;
    },
    async batch(statements) {
      return statements.map((statement) => ({ results: handlers.all?.(statement.sql, statement.values) || [] }));
    },
  };
}

const signedIn = (path, init = {}) => new Request(`https://example.com${path}`, {
  ...init,
  headers: { cookie: "record_session=test-session", ...(init.headers || {}) },
});

test("Spin skips your own picks and prefers records you haven't heard", () => {
  const choice = chooseSpin({
    albumIds: ["mine", "heard", "fresh"],
    ownAlbumIds: ["mine"],
    heardAlbumIds: ["heard"],
    random: () => 0.99,
  });
  assert.deepEqual(choice, { albumId: "fresh", allHeard: false });
});

test("Spin comes back around once everything is heard, avoiding the last record", () => {
  const choice = chooseSpin({
    albumIds: ["a", "b"],
    ownAlbumIds: [],
    heardAlbumIds: ["a", "b"],
    excludeId: "a",
    random: () => 0,
  });
  assert.deepEqual(choice, { albumId: "b", allHeard: true });
  assert.equal(chooseSpin({ albumIds: ["mine"], ownAlbumIds: ["mine"], heardAlbumIds: [] }).albumId, null);
});

test("seeded order is stable for one seed and changes with another", () => {
  const ids = Array.from({ length: 40 }, (_, index) => trackId(index));
  const first = seededOrder(ids, "seed-a", (id) => id);
  assert.deepEqual(seededOrder([...ids].reverse(), "seed-a", (id) => id), first);
  assert.notDeepEqual(seededOrder(ids, "seed-b", (id) => id), first);
  assert.deepEqual([...first].sort(), [...ids].sort());
});

test("volumes are contiguous, balanced, and near CD length", () => {
  const tracks = Array.from({ length: 100 }, (_, index) => ({ spotifyId: trackId(index), durationMs: 200_000 + index * 1000 }));
  const volumes = splitIntoVolumes(tracks, 75 * 60 * 1000);
  assert.equal(volumes.length, Math.round(tracks.reduce((sum, track) => sum + track.durationMs, 0) / (75 * 60 * 1000)));
  assert.deepEqual(volumes.flat(), tracks);
  const lengths = volumes.map((volume) => volume.reduce((sum, track) => sum + track.durationMs, 0));
  assert.ok(Math.max(...lengths) - Math.min(...lengths) < 300_000);
  assert.deepEqual(splitIntoVolumes([]), []);
});

test("the plan uses each song once in mixtapes and gives every member a tape", () => {
  const tracks = [
    { userId: "u1", spotifyId: trackId(1), durationMs: 240_000 },
    { userId: "u2", spotifyId: trackId(1), durationMs: 240_000 },
    { userId: "u2", spotifyId: trackId(2), durationMs: 0 },
    { userId: "u1", spotifyId: "not a spotify id", durationMs: 240_000 },
  ];
  const plan = buildPlaylistPlan({
    groupName: "Test Group",
    season: 2026,
    seed: "seed",
    members: [{ userId: "u1", username: "alex" }, { userId: "u2", username: "sam" }, { userId: "u3", username: "kit" }],
    tracks,
  });
  const mixtapes = plan.filter((entry) => entry.kind === "mixtape");
  assert.equal(mixtapes.length, 1);
  assert.equal(mixtapes[0].name, "Test Group Mixtape Vol. 1");
  assert.deepEqual([...mixtapes[0].trackIds].sort(), [trackId(1), trackId(2)]);
  assert.equal(mixtapes[0].durationMs, 240_000 + 210_000);
  const friends = plan.filter((entry) => entry.kind === "friend");
  assert.deepEqual(friends.map((entry) => entry.username), ["alex", "sam"]);
  assert.deepEqual(friends[0].trackIds, [trackId(1)]);
  assert.equal(friends[1].trackIds.length, 2);
});

test("playlist status compares the plan with what Spotify last received", () => {
  const plan = [
    { key: "mixtape:1", kind: "mixtape", volume: 1, name: "V1", trackCount: 2, durationMs: 1, contentHash: "same" },
    { key: "mixtape:2", kind: "mixtape", volume: 2, name: "V2", trackCount: 2, durationMs: 1, contentHash: "new-hash" },
    { key: "friend:u1", kind: "friend", username: "alex", name: "alex", trackCount: 1, durationMs: 1, contentHash: "x" },
  ];
  const rows = [
    { key: "mixtape:1", spotifyPlaylistId: "p1", spotifyOwnerId: "ben", contentHash: "same", trackCount: 2 },
    { key: "mixtape:2", spotifyPlaylistId: "p2", spotifyOwnerId: "ben", contentHash: "old-hash", trackCount: 2 },
    { key: "mixtape:3", spotifyPlaylistId: "p3", spotifyOwnerId: "ben", contentHash: "old", trackCount: 5, name: "V3" },
  ];
  const result = describePlaylists({ plan, rows }, "ben");
  assert.deepEqual(result.mixtapes.map((tape) => tape.status), ["synced", "changed"]);
  assert.equal(result.friends[0].status, "new");
  assert.deepEqual(result.retired.map((tape) => tape.key), ["mixtape:3"]);
  assert.equal(describePlaylists({ plan, rows }, "someone-else").mixtapes[0].status, "new");
});

test("playlist items go to Spotify in batches of 100, in order", async () => {
  const calls = [];
  const ids = Array.from({ length: 230 }, (_, index) => trackId(index));
  await replacePlaylistItems(async (method, path, body) => calls.push({ method, path, count: body.uris.length, first: body.uris[0] }), "abc", ids);
  assert.deepEqual(calls.map((call) => [call.method, call.count]), [["PUT", 100], ["POST", 100], ["POST", 30]]);
  assert.equal(calls[1].first, `spotify:track:${ids[100]}`);
  assert.equal(calls[0].path, "/playlists/abc/items");

  calls.length = 0;
  await replacePlaylistItems(async (method, path, body) => calls.push({ method, count: body.uris.length }), "abc", []);
  assert.deepEqual(calls, [{ method: "PUT", count: 0 }]);
});

test("the saved Spotify sign-in is encrypted and needs the right key", async () => {
  const env = { SPOTIFY_TOKEN_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))) };
  const cipher = await encryptToken(env, { refreshToken: "secret-refresh" });
  assert.ok(!cipher.includes("secret-refresh"));
  assert.deepEqual(await decryptToken(env, cipher), { refreshToken: "secret-refresh" });
  const otherEnv = { SPOTIFY_TOKEN_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(8))) };
  await assert.rejects(decryptToken(otherEnv, cipher), { code: "spotify_reconnect" });
  await assert.rejects(encryptToken({}, {}), { code: "spotify_token_key_missing" });
});

const OPEN = { RECORD_CLUB_OPENS_AT: "2026-01-01T00:00:00-05:00" };
const CLOSED = { RECORD_CLUB_OPENS_AT: "2099-01-01T00:00:00-05:00" };
const member = { id: "u2", username: "alex", groupId: "badabing" };
const groupPicks = (sql) => {
  if (/FROM record_list_items/.test(sql)) {
    return [
      { userId: "u3", username: "sam", review: "loud", spotifyId: "albumA", name: "A", artistName: "X", totalTracks: 9 },
      { userId: "u2", username: "alex", review: "", spotifyId: "albumB", name: "B", artistName: "Y", totalTracks: 9 },
    ];
  }
  if (/FROM record_track_favorites/.test(sql)) return [{ userId: "u3", spotifyId: trackId(1), name: "Song" }];
  return [];
};
// 10 finished rounds unlock the spoilers; 0, in a group with rounds to play, keeps them locked.
const rounds = (count, more = () => null) => (sql) => {
  if (/record_game_plays/.test(sql)) return count;
  if (/SELECT 1 AS ready/.test(sql)) return { ready: 1 };
  return more(sql);
};

test("Listen opens for every member once the minigames open", async () => {
  const spin = (env) => getSpin({ request: signedIn("/api/listen/spin"), env });
  const open = await spin({ ...OPEN, DB: sessionDb(member, { all: groupPicks, first: rounds(10) }) });
  assert.equal(open.status, 200);
  assert.equal((await open.json()).spin.album.spotifyId, "albumA");
  assert.equal((await spin({ ...CLOSED, DB: sessionDb(member) })).status, 403);
  const signedOut = await getSpin({ request: new Request("https://example.com/api/listen/spin"), env: {} });
  assert.equal(signedOut.status, 401);
});

test("Spin hides who picked it until the member unlocks Liner Notes", async () => {
  const lockedDb = sessionDb(member, { all: groupPicks, first: rounds(0) });
  const locked = await (await getSpin({ request: signedIn("/api/listen/spin"), env: { ...OPEN, DB: lockedDb } })).json();
  assert.equal(locked.spin.locked, true);
  assert.deepEqual(locked.spin.pickers, []);
  assert.ok(!lockedDb.queries.some((query) => /record_track_favorites/.test(query.sql)));
  assert.ok(!JSON.stringify(locked).includes("sam"));

  const db = sessionDb(member, { all: groupPicks, first: rounds(10) });
  const payload = await (await getSpin({ request: signedIn("/api/listen/spin"), env: { ...OPEN, DB: db } })).json();
  assert.deepEqual(payload.progress, { heard: 0, total: 1 });
  assert.deepEqual(payload.spin.pickers, [{ username: "sam", review: "loud", favorites: [{ spotifyId: trackId(1), name: "Song" }] }]);
  for (const query of db.queries.filter((item) => /record_list_items li|record_track_favorites f/.test(item.sql))) {
    assert.match(query.sql, /group_id = \?/);
    assert.ok(query.values.includes("badabing"));
  }
});

test("the heard list names who picked each record once unlocked", async () => {
  const all = (sql) => {
    if (/FROM record_heard_albums/.test(sql)) return [{ albumId: "albumA", heardAt: "2026-12-02T00:00:00.000Z" }];
    return groupPicks(sql);
  };
  const { onRequestGet: getListen } = await import("../functions/api/listen/index.js");
  const load = (count) => getListen({
    request: signedIn("/api/listen"),
    env: { ...OPEN, DB: sessionDb(member, { all, first: rounds(count) }) },
  }).then((response) => response.json());
  const mark = (count) => postHeard({
    request: signedIn("/api/listen/heard", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://example.com" },
      body: JSON.stringify({ albumId: "albumA", heard: true }),
    }),
    env: { ...OPEN, DB: sessionDb(member, { all, first: rounds(count) }) },
  }).then((response) => response.json());

  for (const request of [load, mark]) {
    assert.deepEqual((await request(10)).heardAlbums.map((album) => album.pickedBy), [["sam"]]);
    const locked = await request(0);
    assert.deepEqual(locked.heardAlbums.map((album) => album.pickedBy), [[]]);
    assert.ok(!JSON.stringify(locked).includes("sam"));
  }
});

test("members see only playlists on Spotify, and friend tapes once unlocked", async () => {
  const all = (sql) => {
    if (/FROM record_groups/.test(sql)) return [{ name: "Badabing" }];
    if (/FROM record_users/.test(sql)) return [{ userId: "u2", username: "alex" }, { userId: "u3", username: "sam" }];
    if (/record_standout_tracks/.test(sql)) {
      return [{ userId: "u2", spotifyId: trackId(1), durationMs: 200_000 }, { userId: "u3", spotifyId: trackId(2), durationMs: 200_000 }];
    }
    if (/FROM record_playlists/.test(sql)) {
      return [{ key: "mixtape:1", spotifyPlaylistId: "p1", spotifyOwnerId: "ben", contentHash: "old", trackCount: 2 }];
    }
    return [];
  };
  const seed = (sql) => (/record_playlist_shuffles/.test(sql) ? { seed: "s" } : null);
  const { onRequestGet: getPlaylists } = await import("../functions/api/listen/playlists/index.js");
  const get = (count) => getPlaylists({
    request: signedIn("/api/listen/playlists"),
    env: { ...OPEN, DB: sessionDb(member, { all, first: rounds(count, seed) }) },
  }).then((response) => response.json());

  const locked = await get(0);
  assert.equal(locked.friendsLocked, true);
  assert.deepEqual(locked.friends, []);
  assert.deepEqual(locked.mixtapes.map((tape) => tape.spotifyPlaylistId), ["p1"]);
  assert.equal(locked.mixtapes[0].status, undefined);
  assert.equal(locked.spotify, undefined);
  assert.ok(!JSON.stringify(locked).includes("sam"));

  const unlocked = await get(10);
  assert.equal(unlocked.friendsLocked, false);
  assert.deepEqual(unlocked.friends, []); // Nobody's tape is on Spotify yet.
});

test("Heard It only accepts records on the group's lists", async () => {
  const owner = { id: "owner", username: "ben", groupId: "badabing" };
  const db = sessionDb(owner, { all: () => [] });
  const response = await postHeard({
    request: signedIn("/api/listen/heard", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://example.com" },
      body: JSON.stringify({ albumId: "elsewhere", heard: true }),
    }),
    env: { DB: db },
  });
  assert.equal(response.status, 404);
  assert.ok(!db.queries.some((query) => /INSERT/.test(query.sql)));
});

test("playlist sync rejects keys that are not playlists", async () => {
  const owner = { id: "owner", username: "ben", groupId: "badabing" };
  const response = await postSync({
    request: signedIn("/api/listen/playlists/sync", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key: "friend:../../x" }),
    }),
    env: { DB: sessionDb(owner) },
  });
  assert.equal(response.status, 400);
});

test("the Listen page opens with the minigames", async () => {
  const { onRequest } = await import("../functions/records/_middleware.js");
  const visit = (env, user) => onRequest({
    env: { ...env, DB: sessionDb(user) },
    request: signedIn("/records/listen/"),
    next: async () => new Response("listen page"),
  });
  assert.equal((await visit(OPEN, member)).status, 200);
  assert.equal((await visit(CLOSED, member)).status, 403);
  assert.equal((await visit(CLOSED, { id: "owner", username: "ben", groupId: "badabing" })).status, 200);
});
