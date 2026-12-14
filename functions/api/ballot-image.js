import { requireUser } from "../_shared/auth.js";
import {
  HttpError,
  assertSameOrigin,
  handleApiError,
  json,
  requireDb,
} from "../_shared/http.js";
import {
  MAX_PREVIEW_BYTES,
  getPreviewImage,
  getShareState,
  savePreviewImage,
} from "../_shared/public-ballot.js";

// The picture a chat app shows for a public ballot link. Anyone with the link may fetch it;
// a wrong link and a private ballot look the same.
export async function onRequestGet({ request, env }) {
  try {
    const token = new URL(request.url).searchParams.get("token");
    const image = await getPreviewImage(requireDb(env), token);
    if (!image) throw new HttpError("This ballot is not public.", 404, "not_found");
    return new Response(image, {
      headers: {
        "content-type": "image/jpeg",
        "cache-control": "no-store",
        "x-robots-tag": "noindex, nofollow",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

// The member's browser uploads the picture it drew (assets/js/ballot-preview.js): a JPEG body.
export async function onRequestPut({ request, env }) {
  try {
    assertSameOrigin(request);
    const user = await requireUser(env, request);
    const db = requireDb(env);
    if (!(request.headers.get("content-type") || "").toLowerCase().startsWith("image/jpeg")) {
      throw new HttpError("Expected a JPEG picture.", 415, "unsupported_media_type");
    }
    if (Number(request.headers.get("content-length")) > MAX_PREVIEW_BYTES) {
      throw new HttpError("That picture is too large.", 413, "image_too_large");
    }
    if (!(await getShareState(db, user.id)).shared) {
      throw new HttpError("Make your ballot public first.", 409, "not_public");
    }
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.length > MAX_PREVIEW_BYTES) {
      throw new HttpError("That picture is too large.", 413, "image_too_large");
    }
    const version = await savePreviewImage(db, user.id, bytes);
    if (!version) throw new HttpError("That is not a usable JPEG picture.", 400, "invalid_image");
    return json({ ok: true, version });
  } catch (error) {
    return handleApiError(error);
  }
}
