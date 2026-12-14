// The public ballot page (src/record-ballot.njk), with the tags a chat app reads to draw a
// link preview. The page itself fills in from /api/public-ballot; these tags exist because
// link previews do not run scripts.
const escapeHtml = (value) => String(value ?? "")
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;");

const NAMES_IN_PREVIEW = 3;

export function ballotPreview(ballot) {
  const title = `${ballot.username}’s ballot · Record Club ${ballot.season}`;
  const names = ballot.albums.slice(0, NAMES_IN_PREVIEW).map((row) => `${row.artistName} – ${row.name}`);
  const more = ballot.albums.length - names.length;
  const description = names.length
    ? `${names.join("; ")}${more > 0 ? `; and ${more} more` : ""}.`
    : `${ballot.username}’s albums of ${ballot.season}.`;
  const image = ballot.albums.find((row) => /^https:\/\//.test(row.imageUrl || ""))?.imageUrl || "";
  return { title, description, image };
}

// Put the preview tags in the page's head. Without a ballot the page is only marked noindex.
// previewUrl: the member's collage (a 1200 x 1200 JPEG); until it exists, the first cover is shown.
export function renderBallotPage(html, ballot, { previewUrl = "" } = {}) {
  let tags = '<meta name="robots" content="noindex, nofollow">\n<meta name="referrer" content="no-referrer">\n';
  let result = html;
  if (ballot) {
    const { title, description, image: firstCover } = ballotPreview(ballot);
    const image = previewUrl || firstCover;
    tags += [
      `<meta name="description" content="${escapeHtml(description)}">`,
      '<meta property="og:type" content="website">',
      `<meta property="og:title" content="${escapeHtml(title)}">`,
      `<meta property="og:description" content="${escapeHtml(description)}">`,
      image ? `<meta property="og:image" content="${escapeHtml(image)}">` : "",
      previewUrl ? '<meta property="og:image:type" content="image/jpeg">' : "",
      previewUrl ? '<meta property="og:image:width" content="1200">' : "",
      previewUrl ? '<meta property="og:image:height" content="1200">' : "",
      previewUrl ? `<meta property="og:image:alt" content="${escapeHtml(`${ballot.username}’s top albums of ${ballot.season}`)}">` : "",
      `<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}">`,
    ].filter(Boolean).join("\n") + "\n";
    result = result.replace(/<title>[\s\S]*?<\/title>/, () => `<title>${escapeHtml(title)}</title>`);
  }
  return result.replace("</head>", () => `${tags}</head>`);
}
