import assert from "node:assert/strict";
import test from "node:test";

import { onRequestPut as putShare, onRequestGet as getShare } from "../functions/api/ballot-share.js";
import { onRequestGet as getPublic } from "../functions/api/public-ballot.js";
import { ballotPreview, renderBallotPage } from "../functions/_shared/ballot-page.js";
import {
  TOKEN_PATTERN,
  getPublicBallot,
  getShareState,
  newBallotToken,
  setShareState,
} from "../functions/_shared/public-ballot.js";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUv";
const member = { id: "u1", username: "ben", groupId: "badabing" };

// A stand-in for D1. `answers` maps a piece of SQL to what first() returns for it.
function fakeDb({ user = member, closed = true, albums = 3, share = null, owner = null } = {}) {
  const db = {
    runs: [],
    batched: [],
    prepare(sql) {
      const query = {
        sql,
        values: [],
        bind(...values) { this.values = values; return this; },
        async first(column) {
          if (sql.includes("FROM record_sessions")) return user;
          if (sql.includes("FROM record_group_seasons")) {
            return closed ? { status: "locked", locksAt: null } : { status: "open", locksAt: null };
          }
          if (sql.includes("COUNT(*)")) return column ? albums : { count: albums };
          if (sql.includes("FROM record_public_ballots pb")) return owner;
          if (sql.includes("FROM record_public_ballots")) return share;
          return null;
        },
        async run() { db.runs.push(this); return { success: true }; },
      };
      return query;
    },
    async batch(statements) {
      db.batched.push(...statements);
      return statements.map(() => ({ results: [] }));
    },
  };
  return db;
}

const put = (body, { origin, db = fakeDb() } = {}) => putShare({
  request: new Request("https://example.com/api/ballot-share", {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      cookie: "record_session=test-session",
      ...(origin ? { origin } : {}),
    },
    body: JSON.stringify(body),
  }),
  env: { DB: db },
});

test("a ballot token is 128 random bits in a URL-safe form", () => {
  const tokens = new Set(Array.from({ length: 50 }, newBallotToken));
  assert.equal(tokens.size, 50);
  for (const token of tokens) assert.match(token, TOKEN_PATTERN);
});

test("a link that is not a token never reaches the database", async () => {
  const db = fakeDb();
  for (const token of [null, "", "short", `${TOKEN}x`, "a/b", "../../etc/passwd", "'; DROP TABLE x;--"]) {
    assert.equal(await getPublicBallot(db, token), null);
  }
  assert.equal(db.batched.length, 0);
});

test("an unknown or private link finds no ballot", async () => {
  assert.equal(await getPublicBallot(fakeDb({ owner: null }), TOKEN), null);
  const sql = [];
  const db = fakeDb({ owner: null });
  const prepare = db.prepare.bind(db);
  db.prepare = (text) => { sql.push(text); return prepare(text); };
  await getPublicBallot(db, TOKEN);
  assert.match(sql[0], /is_public = 1/);
});

test("a public ballot shows what the member chose to publish, and no IDs", async () => {
  const db = fakeDb({ owner: { userId: "u1", season: 2026, username: "ben" } });
  const ballot = await getPublicBallot(db, TOKEN);
  assert.deepEqual(Object.keys(ballot).sort(), ["albums", "favorites", "season", "standouts", "username"]);
  assert.equal(ballot.username, "ben");
  assert.equal(db.batched.length, 3);
  for (const query of db.batched) {
    assert.deepEqual(query.values, ["u1", 2026]);
    assert.doesNotMatch(query.sql, /user_id AS|group_id|password|token/i);
  }
});

test("making a ballot public keeps its link; making it private only switches it off", async () => {
  const db = fakeDb({ share: { token: TOKEN } });
  const state = await setShareState(db, "u1", true, { season: 2026, now: new Date("2026-12-13T12:00:00Z") });
  assert.deepEqual(state, { shared: true, path: `/records/ballot/${TOKEN}` });
  assert.match(db.runs[0].sql, /ON CONFLICT \(user_id, season\) DO UPDATE SET is_public = 1/);
  assert.doesNotMatch(db.runs[0].sql.split("DO UPDATE")[1], /token/);
  assert.equal(db.runs[0].values[0], "u1");
  assert.match(db.runs[0].values[2], TOKEN_PATTERN);

  await setShareState(db, "u1", false, { season: 2026 });
  assert.match(db.runs[1].sql, /^UPDATE record_public_ballots SET is_public = 0/);
  assert.deepEqual(await getShareState(fakeDb({ share: null }), "u1"), { shared: false, path: null });
});

test("the share API needs a signed-in member", async () => {
  const response = await getShare({ request: new Request("https://example.com/api/ballot-share"), env: { DB: fakeDb() } });
  assert.equal(response.status, 401);
});

test("only a finished ballot with albums can be made public", async () => {
  const open = await put({ public: true }, { db: fakeDb({ closed: false }) });
  assert.equal(open.status, 409);
  assert.equal((await open.json()).error.code, "ballot_open");

  const empty = await put({ public: true }, { db: fakeDb({ albums: 0 }) });
  assert.equal(empty.status, 409);
  assert.equal((await empty.json()).error.code, "ballot_empty");

  const made = await put({ public: true }, { db: fakeDb({ share: { token: TOKEN } }) });
  assert.equal(made.status, 200);
  assert.deepEqual(await made.json(), { shared: true, path: `/records/ballot/${TOKEN}` });
});

test("a ballot can always be made private, and the request must be exact", async () => {
  const db = fakeDb({ closed: false });
  const response = await put({ public: false }, { db });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { shared: false, path: null });
  assert.equal(db.runs.length, 1);

  for (const body of [{}, { public: "yes" }, { public: 1 }, null]) {
    assert.equal((await put(body)).status, 400);
  }
});

test("another site cannot change a member's sharing", async () => {
  const db = fakeDb();
  const response = await put({ public: true }, { origin: "https://evil.example", db });
  assert.equal(response.status, 403);
  assert.equal(db.runs.length, 0);
});

test("the public API needs no sign-in, hides a wrong link, and asks search engines to stay away", async () => {
  const request = (token) => new Request(`https://example.com/api/public-ballot?token=${token}`);
  const missing = await getPublic({ request: request("nope"), env: { DB: fakeDb() } });
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error.code, "not_found");

  const found = await getPublic({
    request: request(TOKEN),
    env: { DB: fakeDb({ owner: { userId: "u1", season: 2026, username: "ben" } }) },
  });
  assert.equal(found.status, 200);
  assert.equal(found.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(found.headers.get("cache-control"), "no-store");
});

const page = "<html><head><title>A Record Club ballot</title></head><body></body></html>";
const ballot = {
  username: "ben",
  season: 2026,
  albums: [
    { artistName: "Big Thief", name: "Double Infinity", imageUrl: "https://i.scdn.co/image/abc" },
    { artistName: "Clairo", name: "Charm", imageUrl: null },
    { artistName: "Geese", name: "Getting Killed", imageUrl: null },
    { artistName: "Wednesday", name: "Bleed", imageUrl: null },
  ],
};

test("link previews name the member, a few records and the first cover", () => {
  const preview = ballotPreview(ballot);
  assert.equal(preview.title, "ben’s ballot · Record Club 2026");
  assert.equal(preview.description,
    "Big Thief – Double Infinity; Clairo – Charm; Geese – Getting Killed; and 1 more.");
  assert.equal(preview.image, "https://i.scdn.co/image/abc");
});

test("the page head gets preview tags, noindex, and escaped text", () => {
  const html = renderBallotPage(page, {
    ...ballot,
    albums: [{ artistName: 'A "quoted" <b>&</b>', name: "$& and $1", imageUrl: "http://insecure.example/x.jpg" }],
  });
  assert.match(html, /<title>ben’s ballot · Record Club 2026<\/title>/);
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(html, /<meta name="referrer" content="no-referrer">/);
  assert.match(html, /A &quot;quoted&quot; &lt;b&gt;&amp;&lt;\/b&gt; – \$&amp; and \$1/);
  assert.doesNotMatch(html, /og:image/);
  assert.match(html, /twitter:card" content="summary"/);
  assert.ok(html.indexOf("og:title") < html.indexOf("</head>"));
});

test("a page with no ballot is only marked noindex", () => {
  const html = renderBallotPage(page, null);
  assert.match(html, /<title>A Record Club ballot<\/title>/);
  assert.match(html, /noindex/);
  assert.doesNotMatch(html, /og:title/);
});
