// Draw the state outlines for the Liner Notes US map as one SVG of strokes, which the page
// uses as a CSS mask so the lines take the theme's colour.
//   node scripts/build-us-map.mjs path/to/states-10m.json
// The input is us-atlas's states-10m.json (US Census cartographic boundaries, public domain):
//   https://cdn.jsdelivr.net/npm/us-atlas@3.0.1/states-10m.json
// Writes assets/images/us-outline.svg: the lower 48 states and D.C. Each border is drawn
// once; the coast and the borders with Canada and Mexico are drawn a little heavier than the
// borders between states.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { US_MAP_HEIGHT, US_MAP_WIDTH, projectUS } from "../functions/_shared/us-albers.js";

const input = process.argv[2];
if (!input) throw new Error("Give the path to states-10m.json.");
const topology = JSON.parse(readFileSync(input, "utf8"));
const { scale: [kx, ky], translate: [dx, dy] } = topology.transform;

// Alaska, Hawaii and the territories are not on this map.
const LEFT_OUT = new Set(["02", "15", "60", "66", "69", "72", "78"]);

// TopoJSON arcs are quantized and delta-encoded: undo both to get longitude and latitude.
const arcs = topology.arcs.map((arc) => {
  let x = 0;
  let y = 0;
  return arc.map(([stepX, stepY]) => {
    x += stepX;
    y += stepY;
    return [x * kx + dx, y * ky + dy];
  });
});

// Count how many drawn states use each arc: two means a border between states.
const uses = new Map();
for (const geometry of topology.objects.states.geometries) {
  if (LEFT_OUT.has(geometry.id)) continue;
  const polygons = geometry.type === "Polygon" ? [geometry.arcs] : geometry.type === "MultiPolygon" ? geometry.arcs : [];
  for (const ring of polygons.flat()) {
    for (const index of ring) {
      const arc = index >= 0 ? index : ~index;
      uses.set(arc, (uses.get(arc) || 0) + 1);
    }
  }
}

// Points closer than this to the last kept point are dropped; the map is drawn at most about
// 1000 pixels wide.
const MIN_STEP = 0.7;
const draw = (arc) => {
  const steps = [];
  let last = null;
  const points = arcs[arc].map(([lon, lat]) => projectUS(lon, lat));
  points.forEach(([x, y], index) => {
    const isEnd = index === points.length - 1;
    if (last && !isEnd && Math.hypot(x - last[0], y - last[1]) < MIN_STEP) return;
    steps.push(`${x.toFixed(1)} ${y.toFixed(1)}`);
    last = [x, y];
  });
  // Skip slivers too small to see.
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  if (Math.max(...xs) - Math.min(...xs) < 1 && Math.max(...ys) - Math.min(...ys) < 1) return "";
  return steps.length > 1 ? `M${steps.join("L")}` : "";
};
const inner = [];
const outer = [];
for (const [arc, count] of uses) (count > 1 ? inner : outer).push(draw(arc));

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${US_MAP_WIDTH} ${US_MAP_HEIGHT}" width="${US_MAP_WIDTH}" height="${US_MAP_HEIGHT}">`
  + `<g fill="none" stroke="#000" stroke-linejoin="round" stroke-linecap="round">`
  + `<path d="${inner.join("")}" stroke-width="0.8"/>`
  + `<path d="${outer.join("")}" stroke-width="1.3"/></g></svg>\n`;
const output = fileURLToPath(new URL("../assets/images/us-outline.svg", import.meta.url));
writeFileSync(output, svg);
console.log(`Wrote ${output} (${inner.length} state borders, ${outer.length} coast and border lines, `
  + `${Math.round(svg.length / 1024)} KB, ${US_MAP_WIDTH}×${US_MAP_HEIGHT}).`);
