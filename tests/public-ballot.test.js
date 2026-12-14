import assert from "node:assert/strict";
import test from "node:test";

import { onRequestPut as putShare, onRequestGet as getShare } from "../functions/api/ballot-share.js";
import { onRequestGet as getImage, onRequestPut as putImage } from "../functions/api/ballot-image.js";
import { onRequestGet as getPublic } from "../functions/api/public-ballot.js";
import { ballotPreview, renderBallotPage } from "../functions/_shared/ballot-page.js";
import {
  MAX_PREVIEW_BYTES,
  TOKEN_PATTERN,
  base64ToBytes,
  bytesToBase64,
  getPreviewImage,
  getPreviewVersion,
  getPublicBallot,
  getShareState,
  newBallotToken,
  savePreviewImage,
  setShareState,
} from "../functions/_shared/public-ballot.js";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUv";
const member = { id: "u1", username: "ben", groupId: "badabing" };

// A stand-in for D1. `answers` maps a piece of SQL to what first() returns for it.
function fakeDb({
  user = member, closed = true, albums = 3, share = null, owner = null, preview = null,
} = {}) {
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
          if (sql.includes("pv.updated_at") || sql.includes("pv.image_base64")) return preview;
          if (sql.includes("FROM record_ballot_previews")) return preview ? { updatedAt: preview.updatedAt } : null;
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
  assert.deepEqual(state, { shared: true, path: `/records/ballot/${TOKEN}`, previewReady: false });
  assert.match(db.runs[0].sql, /ON CONFLICT \(user_id, season\) DO UPDATE SET is_public = 1/);
  assert.doesNotMatch(db.runs[0].sql.split("DO UPDATE")[1], /token/);
  assert.equal(db.runs[0].values[0], "u1");
  assert.match(db.runs[0].values[2], TOKEN_PATTERN);

  await setShareState(db, "u1", false, { season: 2026 });
  assert.match(db.runs[1].sql, /^UPDATE record_public_ballots SET is_public = 0/);
  assert.deepEqual(await getShareState(fakeDb({ share: null }), "u1"),
    { shared: false, path: null, previewReady: false });
  const withPicture = fakeDb({ share: { token: TOKEN }, preview: { updatedAt: "2026-12-13T12:00:00.000Z" } });
  assert.equal((await getShareState(withPicture, "u1")).previewReady, true);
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
  assert.deepEqual(await made.json(), { shared: true, path: `/records/ballot/${TOKEN}`, previewReady: false });
});

test("a ballot can always be made private, and the request must be exact", async () => {
  const db = fakeDb({ closed: false });
  const response = await put({ public: false }, { db });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { shared: false, path: null, previewReady: false });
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

// --- the picture a chat app shows ---

// A stand-in for a JPEG: the first bytes are what the server checks.
const jpeg = (length = 5000) => {
  const bytes = new Uint8Array(length).fill(7);
  bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  return bytes;
};
const upload = (body, { type = "image/jpeg", origin, db = fakeDb({ share: { token: TOKEN } }) } = {}) => putImage({
  request: new Request("https://example.com/api/ballot-image", {
    method: "PUT",
    headers: { "content-type": type, cookie: "record_session=test-session", ...(origin ? { origin } : {}) },
    body,
  }),
  env: { DB: db },
});

test("picture bytes survive being kept as text", () => {
  const bytes = jpeg(100_000);
  assert.deepEqual(base64ToBytes(bytesToBase64(bytes)), bytes);
});

test("only a JPEG of sensible size is kept, and it replaces the last one", async () => {
  const db = fakeDb();
  assert.ok(await savePreviewImage(db, "u1", jpeg(), { season: 2026, now: new Date("2026-12-13T12:00:00Z") }));
  assert.match(db.runs[0].sql, /ON CONFLICT \(user_id, season\) DO UPDATE/);
  assert.equal(db.runs[0].values[1], 2026);
  assert.equal(await savePreviewImage(db, "u1", new Uint8Array(5000).fill(1)), null);
  assert.equal(await savePreviewImage(db, "u1", jpeg(50)), null);
  assert.equal(await savePreviewImage(db, "u1", jpeg(MAX_PREVIEW_BYTES + 1)), null);
  assert.equal(db.runs.length, 1);
});

test("a member uploads the picture for their own public ballot", async () => {
  const db = fakeDb({ share: { token: TOKEN } });
  const response = await upload(jpeg(), { db });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).ok, true);
  assert.equal(db.runs.length, 1);
  assert.equal(db.runs[0].values[0], "u1");
});

test("the picture upload needs sign-in, a public ballot, a JPEG, and the site's own origin", async () => {
  const noSession = await putImage({
    request: new Request("https://example.com/api/ballot-image", {
      method: "PUT", headers: { "content-type": "image/jpeg" }, body: jpeg(),
    }),
    env: { DB: fakeDb({ user: null }) },
  });
  assert.equal(noSession.status, 401);

  const priv = fakeDb({ share: null });
  const notPublic = await upload(jpeg(), { db: priv });
  assert.equal(notPublic.status, 409);
  assert.equal((await notPublic.json()).error.code, "not_public");
  assert.equal(priv.runs.length, 0);

  assert.equal((await upload(jpeg(), { type: "text/html" })).status, 415);
  assert.equal((await upload(new Uint8Array(5000).fill(1))).status, 400);
  assert.equal((await upload(jpeg(MAX_PREVIEW_BYTES + 10))).status, 413);

  const stranger = fakeDb({ share: { token: TOKEN } });
  assert.equal((await upload(jpeg(), { origin: "https://evil.example", db: stranger })).status, 403);
  assert.equal(stranger.runs.length, 0);
});

test("anyone with the link can fetch the picture; a wrong link or private ballot cannot", async () => {
  const bytes = jpeg();
  const request = (token) => new Request(`https://example.com/api/ballot-image?token=${token}`);
  const found = await getImage({
    request: request(TOKEN),
    env: { DB: fakeDb({ preview: { image: bytesToBase64(bytes), updatedAt: "2026-12-13T12:00:00.000Z" } }) },
  });
  assert.equal(found.status, 200);
  assert.equal(found.headers.get("content-type"), "image/jpeg");
  assert.equal(found.headers.get("cache-control"), "no-store");
  assert.deepEqual(new Uint8Array(await found.arrayBuffer()), bytes);

  assert.equal((await getImage({ request: request(TOKEN), env: { DB: fakeDb({ preview: null }) } })).status, 404);
  assert.equal((await getImage({ request: request("nope"), env: { DB: fakeDb() } })).status, 404);
  assert.equal(await getPreviewImage(fakeDb(), "../x"), null);
  assert.equal(await getPreviewVersion(fakeDb({ preview: { updatedAt: "2026-12-13T12:00:00.000Z" } }), TOKEN),
    Date.parse("2026-12-13T12:00:00.000Z"));
  assert.equal(await getPreviewVersion(fakeDb({ preview: null }), TOKEN), null);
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

test("link previews use the member's collage when there is one", () => {
  const url = "https://ben-wyatt.com/api/ballot-image?token=abc&v=1";
  const html = renderBallotPage(page, ballot, { previewUrl: url });
  assert.match(html, /og:image" content="https:\/\/ben-wyatt\.com\/api\/ballot-image\?token=abc&amp;v=1"/);
  assert.match(html, /og:image:width" content="1200"/);
  assert.match(html, /og:image:height" content="1200"/);
  assert.match(html, /og:image:alt" content="ben’s top albums of 2026"/);
  assert.match(html, /twitter:card" content="summary_large_image"/);
  assert.doesNotMatch(html, /i\.scdn\.co/);
  // Until the collage exists, the first cover still shows.
  assert.match(renderBallotPage(page, ballot), /og:image" content="https:\/\/i\.scdn\.co\/image\/abc"/);
});
