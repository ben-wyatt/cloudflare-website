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
export function renderBallotPage(html, ballot) {
  let tags = '<meta name="robots" content="noindex, nofollow">\n<meta name="referrer" content="no-referrer">\n';
  let result = html;
  if (ballot) {
    const { title, description, image } = ballotPreview(ballot);
    tags += [
      `<meta name="description" content="${escapeHtml(description)}">`,
      '<meta property="og:type" content="website">',
      `<meta property="og:title" content="${escapeHtml(title)}">`,
      `<meta property="og:description" content="${escapeHtml(description)}">`,
      image ? `<meta property="og:image" content="${escapeHtml(image)}">` : "",
      `<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}">`,
    ].filter(Boolean).join("\n") + "\n";
    result = result.replace(/<title>[\s\S]*?<\/title>/, () => `<title>${escapeHtml(title)}</title>`);
  }
  return result.replace("</head>", () => `${tags}</head>`);
}
