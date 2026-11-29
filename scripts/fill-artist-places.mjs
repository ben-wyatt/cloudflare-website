// Decide where each picked album's artist is from, for the Liner Notes "Passport stamps"
// map. Reads the album's researched write-up (record_album_research), so run
// scripts/research-albums.mjs first; then run scripts/geocode-places.mjs for the new places.
//   node scripts/fill-artist-places.mjs [--group badabing]   (albums not placed yet)
//   node scripts/fill-artist-places.mjs --check-all          (every album again)
//   node scripts/fill-artist-places.mjs --artist "Ciarán"   (one artist again; repeat for more)
//   add --dry-run to print and save nothing.
// A place is a person's birthplace or a group's hometown (where it formed), as MusicBrainz
// means by "begin area"; a compilation or soundtrack takes where the music was made. Each
// answer carries a region, the larger place that pins the hometown down (Golden, Texas, not
// Golden, Colorado), which the geocoder checks its match against. It is saved as
// facts_json.place = { country, area, region, basis, evidence } and wins over the
// MusicBrainz fields. Only album and artist facts are sent to the model, never notes.
import { d1Query, d1Write, mapLimit, openRouterJson, sqlText } from "./lib/remote-d1.mjs";

const MODEL = "google/gemini-3-flash-preview";
const BASES = ["born", "formed", "raised", "based", "made"];
const args = process.argv.slice(2);
const checkAll = args.includes("--check-all");
const dryRun = args.includes("--dry-run");
const groupIndex = args.indexOf("--group");
const group = groupIndex >= 0 ? args[groupIndex + 1] : "";
if (group && !/^[a-z0-9-]+$/.test(group)) throw new Error("Give a group id such as badabing.");
const onlyArtists = args.flatMap((arg, index) => (args[index - 1] === "--artist" ? [arg] : []));

const albums = d1Query(`SELECT DISTINCT a.spotify_id AS id, a.name, a.artist_name AS artistName,
    json_extract(f.facts_json, '$.artist') AS artistJson,
    json_extract(f.facts_json, '$.place') AS placeJson,
    json_extract(r.research_json, '$.artist') AS researchArtist,
    json_extract(r.research_json, '$.story') AS researchStory
  FROM record_list_items li
  JOIN record_users u ON u.id = li.user_id
  JOIN record_albums a ON a.spotify_id = li.spotify_album_id
  JOIN record_album_facts f ON f.spotify_album_id = a.spotify_id
  LEFT JOIN record_album_research r ON r.spotify_album_id = a.spotify_id
  WHERE li.season = 2026 ${group ? `AND u.group_id = ${sqlText(group)}` : ""}
  ORDER BY a.artist_name, a.name`);

const parse = (json) => {
  try {
    return JSON.parse(json || "null");
  } catch {
    return null;
  }
};

// One answer per artist, so every record by an artist gets the same pin; the model reads up
// to three of the artist's write-ups. A new record by an artist who is already placed takes
// that place without asking. Places saved before regions existed are asked about again.
const byArtist = new Map();
for (const album of albums) {
  if (!byArtist.has(album.artistName)) byArtist.set(album.artistName, []);
  byArtist.get(album.artistName).push(album);
}
const placed = (album) => (parse(album.placeJson)?.basis ? parse(album.placeJson) : null);
const todo = [];
const copies = [];
for (const [artistName, records] of byArtist) {
  const known = records.map(placed).find(Boolean);
  if (onlyArtists.length) {
    if (onlyArtists.includes(artistName)) todo.push({ artistName, records });
  } else if (checkAll || !known) todo.push({ artistName, records });
  else if (!onlyArtists.length) for (const album of records.filter((record) => !placed(record))) copies.push({ album, place: known });
}
console.log(`Asking about ${todo.length} of ${byArtist.size} artists (${albums.length} albums) with ${MODEL}.`);

const instructions = `You decide where a music artist is from, for pins on a world map.
- A person: where they were born. Use the write-ups' birthplace. If they name none, use the MusicBrainz begin area (MusicBrainz means birthplace by it). Only if neither names one, use where they grew up; only if nothing says where they grew up, where they are based. A birthplace given only as a country, nation or region ("born in England") is not a hometown: if the write-ups name a town where they grew up with the same country code (England and Northern Ireland are both GB), use that town, basis "raised".
- A group or duo: the city where it formed. If unknown, where it is based.
- "Various Artists" compilations and soundtracks: where the music was made (a Bollywood film soundtrack: Mumbai).
- MusicBrainz sometimes gives the country an artist lives in now, not the one their hometown is in, and its begin area is a bare name that can match a namesake town elsewhere. Trust the write-up over it.
- hometown: the city, town or neighborhood, name only (no region or country), as specific as the sources allow; when MusicBrainz names the same place, keep its spelling. When the sources name only a state or region and no town ("born and raised in New Jersey"), that state or region is the hometown. null when no source names a place smaller than a country.
- region: the larger place that tells the hometown apart from namesakes: the city for a neighborhood (Brixton: London), else the US state, Canadian province, UK nation (England, Scotland, Wales, Northern Ireland), or the country's first-level region. Use English names. null when hometown is null or is itself a state or region.
- country: ISO 3166-1 alpha-2 code of the country the hometown is in (Belfast, Northern Ireland: GB; Tigray: ET), or of the artist's country when there is no hometown; null when nothing says.
- basis: why this place: "born", "formed", "raised", "based" or "made".
- evidence: a short quote from a write-up (or "MusicBrainz") that supports the answer.
Reply with JSON only: {"hometown": "Golden" | null, "region": "Texas" | null, "country": "US" | null, "basis": "born", "evidence": "..."}`;

let cost = 0;
const results = await mapLimit(todo, 6, async ({ artistName, records }) => {
  const album = records[0];
  const artist = parse(album.artistJson) || {};
  const withWriteUps = records.filter((record) => record.researchArtist).slice(0, 3);
  const facts = {
    artist: artistName,
    albums: records.map((record) => record.name).slice(0, 10),
    musicbrainz: { name: artist.name, type: artist.type, country: artist.country || null,
      beginArea: artist.beginArea || null, area: artist.area || null, disambiguation: artist.disambiguation || null },
    writeUps: withWriteUps.map((record, index) => ({ album: record.name,
      artist: String(record.researchArtist || "").slice(0, index ? 1200 : 2500),
      story: index ? undefined : String(record.researchStory || "").slice(0, 1200) })),
  };
  try {
    const reply = await openRouterJson({ model: MODEL, maxTokens: 300, messages: [
      { role: "system", content: instructions },
      { role: "user", content: JSON.stringify(facts) },
    ] });
    cost += reply.cost;
    const text = (value) => String(value || "").trim() || null;
    const country = /^[A-Z]{2}$/.test(String(reply.data.country || "").toUpperCase()) ? String(reply.data.country).toUpperCase() : null;
    const area = text(reply.data.hometown);
    const region = area ? text(reply.data.region) : null;
    const basis = BASES.includes(reply.data.basis) ? reply.data.basis : "based";
    return { records, artist, country, area, region, basis, evidence: String(reply.data.evidence || "").slice(0, 240) };
  } catch (error) {
    console.warn(`  skipped ${artistName}: ${error.message}`);
    return null;
  }
});

const updates = [];
const save = (album, place) => updates.push(`UPDATE record_album_facts
    SET facts_json = json_set(facts_json, '$.place', json(${sqlText(JSON.stringify(place))}))
    WHERE spotify_album_id = ${sqlText(album.id)}`);
const describe = (place) => `${place.area || "—"}${place.region ? ` (${place.region})` : ""}, ${place.country || "—"}`;
for (const { album, place } of copies) {
  console.log(`  + ${album.artistName} – ${album.name}: ${describe(place)} [${place.basis}], as their other records`);
  save(album, place);
}
for (const result of results.filter(Boolean)) {
  const { records, artist, country, area, region, basis, evidence } = result;
  const saved = placed(records[0]) || parse(records[0].placeJson);
  const now = saved
    ? { country: saved.country, area: saved.area || "" }
    : { country: artist.country ? String(artist.country).toUpperCase() : null, area: String(artist.beginArea || "").trim() };
  const same = country === now.country && (area || "") === now.area;
  const count = records.length > 1 ? ` (${records.length} records)` : "";
  console.log(`${same ? "  =" : "  ≠"} ${records[0].artistName}${count}: ${now.area || "—"}, ${now.country || "—"} → ${describe({ area, region, country })} [${basis}]${same ? "" : `  “${evidence}”`}`);
  if (!country) continue;
  for (const album of records) save(album, { country, area: area || "", region: region || "", basis, evidence, model: MODEL });
}
if (!dryRun && updates.length) d1Write(updates);
console.log(`${updates.length} places ${dryRun ? "would be saved" : "saved"}; cost $${cost.toFixed(4)}.`);
