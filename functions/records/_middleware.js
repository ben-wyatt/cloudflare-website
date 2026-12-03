import { getSessionUser, isRecordClubOwner } from "../_shared/auth.js";
import { canPlayRecordGames, isAnyGroupReleased, opensAt } from "../_shared/record-access.js";
import { OPENING_PATH, withOpeningTime } from "../_shared/record-opening.js";
import { ACTIVITY_PATH, canSeeActivity } from "../_shared/record-activity.js";

// Pages that open with RECORD_CLUB_OPENS_AT or the RECORD_CLUB_RELEASE flag. Wrapped and the
// lists also need the member to finish enough game rounds; their APIs check that, and the
// pages explain it.
const RELEASED_PATHS = new Set([
  "/records/game/",
  "/records/games/",
  "/records/match/",
  "/records/wrapped/",
  "/records/lists/",
  "/records/guess/",
  "/records/crates/",
  "/records/mixtapes/",
]);

// Listen is Ben's own preview for now (ben and ben_dev).
const LISTEN_PATH = "/records/listen/";

function normalizedPath(request) {
  const pathname = new URL(request.url).pathname;
  return pathname.endsWith("/") ? pathname : `${pathname}/`;
}

function notFound() {
  return new Response("Not found.", {
    status: 404,
    headers: {
      "content-type": "text/plain; charset=UTF-8",
      "cache-control": "private, no-store",
    },
  });
}

function notOpen() {
  return new Response("The Record Club minigames are not open yet.", {
    status: 403,
    headers: {
      "content-type": "text/plain; charset=UTF-8",
      "cache-control": "private, no-store",
    },
  });
}

export async function onRequest(context) {
  const { env, request } = context;
  const path = normalizedPath(request);
  const now = Date.now();
  if (path === OPENING_PATH) {
    const page = await context.next();
    return page.ok ? withOpeningTime(page, env, now) : page;
  }
  // The owner's activity page does not exist for anyone else.
  if (path.startsWith(ACTIVITY_PATH)) {
    if (!canSeeActivity(await getSessionUser(env, request))) return notFound();
    const page = await context.next();
    const headers = new Headers(page.headers);
    headers.set("cache-control", "private, no-store");
    return new Response(page.body, { status: page.status, headers });
  }
  if (path.startsWith(LISTEN_PATH)) {
    if (!isRecordClubOwner(await getSessionUser(env, request))) return notFound();
    const page = await context.next();
    const headers = new Headers(page.headers);
    headers.set("cache-control", "private, no-store");
    return new Response(page.body, { status: page.status, headers });
  }
  if (!RELEASED_PATHS.has(path)) return context.next();

  const user = await getSessionUser(env, request);
  if (canPlayRecordGames(env, user, now)) return context.next();
  // Once any group is released, a signed-out visitor gets the page's own sign-in prompt.
  if (!user && isAnyGroupReleased(env, now)) return context.next();

  // Before the opening, everyone else sees the countdown in place of the page. After it, only
  // an account with no group can still land here.
  const opening = opensAt(env);
  if (!opening || now >= opening.getTime() || !env.ASSETS) return notOpen();
  const page = await env.ASSETS.fetch(new URL(OPENING_PATH, request.url));
  return page.ok ? withOpeningTime(page, env, now, 403) : notOpen();
}
