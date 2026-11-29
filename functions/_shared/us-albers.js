// The Albers equal-area conic projection the US Census and USGS use for maps of the lower 48
// states (standard parallels 29.5°N and 45.5°N, centered on 96°W), sized to the Liner Notes
// US map. scripts/build-us-map.mjs draws the state outlines with it, and the Domestic flights
// slide places its pins with it, so the two always line up. Alaska, Hawaii and the
// territories are not on this map; their artists still appear on the world map.
const RAD = Math.PI / 180;
const PHI1 = 29.5 * RAD;
const PHI2 = 45.5 * RAD;
const PHI0 = 37.5 * RAD;
const LAMBDA0 = -96 * RAD;
const N = (Math.sin(PHI1) + Math.sin(PHI2)) / 2;
const C = Math.cos(PHI1) ** 2 + 2 * N * Math.sin(PHI1);
const RHO0 = Math.sqrt(C - 2 * N * Math.sin(PHI0)) / N;

function raw(lon, lat) {
  const rho = Math.sqrt(C - 2 * N * Math.sin(lat * RAD)) / N;
  const theta = N * (lon * RAD - LAMBDA0);
  return [rho * Math.sin(theta), RHO0 - rho * Math.cos(theta)];
}

// The corners of the lower 48: Cape Flattery and the 49th parallel at both ends of its run,
// Maine's Northwest Angle and West Quoddy Head, the Florida Keys and the tip of Texas, Point
// Arguello and the Mexican border at the Pacific.
const EXTREMES = [[-124.8, 48.4], [-123.3, 49], [-95.2, 49.4], [-69.2, 47.5], [-67, 44.8], [-80.1, 25.1],
  [-81.8, 24.5], [-97.4, 25.8], [-117.1, 32.5], [-120.6, 34.6], [-124.4, 40.4], [-110, 49], [-82.4, 45.9]];
const points = EXTREMES.map(([lon, lat]) => raw(lon, lat));
const PAD = 0.015;
const minX = Math.min(...points.map(([x]) => x));
const maxX = Math.max(...points.map(([x]) => x));
const minY = Math.min(...points.map(([, y]) => y));
const maxY = Math.max(...points.map(([, y]) => y));
const spanX = (maxX - minX) * (1 + 2 * PAD);

export const US_MAP_WIDTH = 1000;
const SCALE = US_MAP_WIDTH / spanX;
const LEFT = minX - (maxX - minX) * PAD;
const TOP = maxY + (maxX - minX) * PAD;
export const US_MAP_HEIGHT = Math.round((TOP - minY + (maxX - minX) * PAD) * SCALE);

// Longitude and latitude in degrees to map units, with 0,0 at the top left.
export function projectUS(lon, lat) {
  const [x, y] = raw(lon, lat);
  return [(x - LEFT) * SCALE, (TOP - y) * SCALE];
}

// Whether a point falls on the map (the lower 48 and D.C., with a little sea around them).
export function onUSMap(lon, lat) {
  if (!(lat >= 24 && lat <= 49.5 && lon >= -125 && lon <= -66.5)) return false;
  const [x, y] = projectUS(lon, lat);
  return x >= 0 && x <= US_MAP_WIDTH && y >= 0 && y <= US_MAP_HEIGHT;
}
