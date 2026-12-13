import { renderBallotPage } from "../../_shared/ballot-page.js";
import { BALLOT_PATH, getPublicBallot } from "../../_shared/public-ballot.js";

// /records/ballot/<token>: the public ballot page, open to anyone with the link.
export async function onRequestGet({ request, env, params }) {
  const page = await env.ASSETS.fetch(new URL(BALLOT_PATH, request.url));
  if (!page.ok) return new Response("Not found.", { status: 404 });

  let ballot = null;
  let looked = false;
  try {
    if (env.DB) {
      ballot = await getPublicBallot(env.DB, String(params.token || ""));
      looked = true;
    }
  } catch (error) {
    // The page still opens; it asks the API for the ballot itself.
    console.error(error);
  }
  return new Response(renderBallotPage(await page.text(), ballot), {
    // A wrong or private link gets the same page, marked 404; the page then says so.
    status: looked && !ballot ? 404 : 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "private, no-store",
      "x-robots-tag": "noindex, nofollow",
      "referrer-policy": "no-referrer",
    },
  });
}
