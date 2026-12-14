import { renderBallotPage } from "../../_shared/ballot-page.js";
import { BALLOT_PATH, getPreviewVersion, getPublicBallot } from "../../_shared/public-ballot.js";

// /records/ballot/<token>: the public ballot page, open to anyone with the link.
export async function onRequestGet({ request, env, params }) {
  const page = await env.ASSETS.fetch(new URL(BALLOT_PATH, request.url));
  if (!page.ok) return new Response("Not found.", { status: 404 });

  let ballot = null;
  let looked = false;
  let previewUrl = "";
  try {
    if (env.DB) {
      const token = String(params.token || "");
      ballot = await getPublicBallot(env.DB, token);
      looked = true;
      // The member's collage, if their browser has made it. The version changes with the picture,
      // so a chat app does not keep showing an old one.
      const version = ballot ? await getPreviewVersion(env.DB, token) : null;
      if (version) {
        previewUrl = `${new URL(request.url).origin}/api/ballot-image?token=${encodeURIComponent(token)}&v=${version}`;
      }
    }
  } catch (error) {
    // The page still opens; it asks the API for the ballot itself.
    console.error(error);
  }
  return new Response(renderBallotPage(await page.text(), ballot, { previewUrl }), {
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
