// Find map coordinates for where each picked album's artist comes from, for the Liner Notes
// "Passport stamps" map, and save them to the remote D1 (record_places).
//   node scripts/geocode-places.mjs            (places not looked up yet, or matched to a namesake)
//   node scripts/geocode-places.mjs --retry    (also places that were not found before)
//   node scripts/geocode-places.mjs --dry-run  (look up and print, save nothing)
// The place is facts_json.place (scripts/fill-artist-places.mjs) or else the artist's
// MusicBrainz begin area and country from record_album_facts (scripts/fetch-album-facts.mjs).
// Each country also gets its own row, for artists with no hometown. A place from
// fill-artist-places carries a region (Golden: Texas), and a match outside that region is a
// namesake (Golden, Colorado), so it is refused, and a saved one is looked up again.
// Lookups use OpenStreetMap's Nominatim, which allows one request a second; only place
// names are sent.
import { d1Query, d1Write, sqlNumber, sqlText, wait } from "./lib/remote-d1.mjs";

const retry = process.argv.includes("--retry");
const dryRun = process.argv.includes("--dry-run");

const rows = d1Query(`WITH artists AS (
    SELECT DISTINCT
      upper(trim(coalesce(json_extract(f.facts_json, '$.place.country'), json_extract(f.facts_json, '$.artist.country')))) AS country,
      trim(coalesce(json_extract(f.facts_json, '$.place.area'), json_extract(f.facts_json, '$.artist.beginArea'), '')) AS area,
      trim(coalesce(json_extract(f.facts_json, '$.place.region'), '')) AS region
    FROM record_album_facts f
    JOIN record_list_items li ON li.spotify_album_id = f.spotify_album_id
  ), wanted AS (
    SELECT country, area, region FROM artists WHERE country GLOB '[A-Z][A-Z]' AND area <> ''
    UNION SELECT country, '', '' FROM artists WHERE country GLOB '[A-Z][A-Z]'
  )
  SELECT w.country, w.area, w.region, p.country IS NOT NULL AS saved, p.lat, p.display_name AS displayName
  FROM wanted w
  LEFT JOIN record_places p ON p.country = w.country AND p.area = w.area
  ORDER BY w.country, w.area, w.region`);

// Accents, case and word order aside, does a place name mention the region? ("City of New
// York" mentions New York City.)
const fold = (text) => String(text || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const words = (text) => fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
function inRegion(displayName, region) {
  if (!region) return true;
  if (fold(displayName).includes(fold(region))) return true;
  const named = new Set(words(displayName));
  return words(region).every((word) => named.has(word));
}

// One row per (country, area). Two artists naming the same town in two regions cannot both be
// saved; the first wins and the clash is printed.
const byKey = new Map();
for (const row of rows) {
  const key = `${row.country}|${row.area}`;
  const first = byKey.get(key);
  if (!first) byKey.set(key, row);
  else if (row.region && first.region && fold(row.region) !== fold(first.region)) {
    console.warn(`  clash: ${row.area}, ${row.country} is wanted in ${first.region} and in ${row.region}; keeping ${first.region}`);
  } else if (row.region && !first.region) byKey.set(key, { ...row, saved: first.saved, lat: first.lat, displayName: first.displayName });
}
const places = [...byKey.values()].filter((row) => !row.saved
  || (row.lat === null && retry)
  || (row.lat !== null && !inRegion(row.displayName, row.region)));
console.log(`Looking up ${places.length} places.`);

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

async function search(query, countryCode) {
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "5");
  if (countryCode) url.searchParams.set("countrycodes", countryCode.toLowerCase());
  url.searchParams.set("q", query);
  const response = await fetch(url, {
    headers: { "user-agent": "record-club-places/1.0 (batch geocoder for a small private site)", "accept-language": "en" },
  });
  if (!response.ok) throw new Error(`Nominatim answered ${response.status}`);
  // Only towns, regions and countries count: a consulate or a shop that shares the name does not.
  return (await response.json()).filter((hit) => ["place", "boundary"].includes(hit.category))
    .map((hit) => ({ lat: Number(hit.lat), lon: Number(hit.lon), displayName: hit.display_name }));
}

// Try the hometown with its region, then the hometown alone, inside the country and then
// worldwide (MusicBrainz begin areas can sit outside the artist's country); each match must
// sit in the region. Failing that, the region itself, so the pin is at least in the right state.
async function geocode({ country, area, region }) {
  if (!area) return (await search(regionNames.of(country) || country, country))[0] || null;
  const named = region && fold(region) !== fold(area) ? `${area}, ${region}` : area;
  const tries = [[named, country], [area, country], [named, ""]];
  // "West Atlanta" is not on the map, but Atlanta is.
  const plain = area.replace(/^(north|south|east|west|northeast|northwest|southeast|southwest|downtown|central|greater|inner)\s+/i, "");
  if (plain !== area) tries.push([region && fold(region) !== fold(plain) ? `${plain}, ${region}` : plain, country]);
  if (region) tries.push([region, country]);
  for (const [index, [query, code]] of tries.entries()) {
    if (index) await wait(1100);
    const isRegion = Boolean(region) && index === tries.length - 1;
    const hit = (await search(query, code)).find((item) => isRegion || inRegion(item.displayName, region));
    if (hit) return { ...hit, regionOnly: isRegion };
  }
  return null;
}

const updates = [];
let found = 0;
for (const place of places) {
  let hit = null;
  try {
    hit = await geocode(place);
  } catch (error) {
    console.warn(`  skipped ${place.area || "(country)"}, ${place.country}: ${error.message}`);
    await wait(1500);
    continue;
  }
  if (hit) found += 1;
  const was = place.saved && place.lat !== null ? `  (was ${place.displayName})` : "";
  const name = `${place.area || "(country)"}${place.region ? ` [${place.region}]` : ""}, ${place.country}`;
  console.log(`  ${hit ? (hit.regionOnly ? "~" : "✓") : "·"} ${name}${hit ? `  ${hit.lat.toFixed(2)}, ${hit.lon.toFixed(2)}  ${hit.displayName}` : "  not found"}${was}`);
  updates.push(`INSERT INTO record_places (country, area, lat, lon, display_name, fetched_at)
    VALUES (${sqlText(place.country)}, ${sqlText(place.area)}, ${hit ? sqlNumber(hit.lat) : "NULL"}, ${hit ? sqlNumber(hit.lon) : "NULL"},
      ${hit ? sqlText(hit.displayName) : "NULL"}, ${sqlText(new Date().toISOString())})
    ON CONFLICT(country, area) DO UPDATE SET lat = excluded.lat, lon = excluded.lon,
      display_name = excluded.display_name, fetched_at = excluded.fetched_at`);
  await wait(1100);
}
if (!dryRun && updates.length) d1Write(updates);
console.log(`Found ${found} of ${places.length} (~ means only the region was found).${dryRun ? " Nothing saved (dry run)." : ""}`);
