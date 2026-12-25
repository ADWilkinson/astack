#!/usr/bin/env node
// Compile a small isometric scene description into clean, editable SVG with
// correct projection, consistent face shading and back-to-front draw order.
// Hand-computing these is where generated isometric art usually breaks.
import { readFileSync, writeFileSync } from "node:fs";

const HELP = `iso: isometric scene JSON -> SVG

Usage:
  node iso.mjs scene.json [--out out.svg]
  node iso.mjs --example        Print an example scene

Prints the SVG without --out (or -o). Exit code: 0 written, 1 bad arguments or
a scene it cannot draw, naming the item.

Projection (true isometric, 30deg):
  sx = (x - y) * cos30 * unit      sy = (x + y) * sin30 * unit - z * unit
Ground lines slope ±0.577, verticals stay vertical, +x runs down-right,
+y runs down-left, +z is up.

Scene fields:
  unit        px per world unit (default 24)
  padding     px around the drawing (default 16)
  stroke      { color, width } applied to every shape (default none)
  palette     named colours; any fill or stroke may reference "$name"
  shade       auto face shading when a box gives only "fill":
              { top: 0, left: -0.12, right: -0.24 } lightness deltas.
              Shading needs a hex colour; any other paints all three alike
  items[]     drawn back to front automatically:
    { "box":  [x, y, z, w, d, h], "fill": "#hex" | { "top","left","right" }, "id"?, "class"? }
    { "tile": [x, y, z, w, d], "fill": "#hex" }                    flat floor plane
    { "path": [[x,y,z], ...], "stroke": "#hex", "width"?: 2, "dash"?: "4 4", "close"?: false }
    { "label": [x, y, z], "text": "...", "fill"?: "#hex", "size"?: 12, "anchor"?: "middle" }
    { "group": "id", "items": [...] }                              emits <g id>
Draw order: a single depth sort across boxes, tiles, paths and groups using
separating axes, so tiles on pedestals and routes behind boxes order
correctly. Items that interpenetrate fall back to centroid depth; split them
into smaller boxes when that looks wrong. Labels always draw last.
`;

const EXAMPLE = {
  unit: 22, padding: 20, stroke: { color: "#1f2a2e", width: 1.5 },
  palette: { ground: "#e9e4d8", wall: "#c9d8d3", accent: "#2f7d6d", ink: "#1f2a2e" },
  items: [
    { tile: [0, 0, 0, 8, 6], fill: "$ground" },
    { box: [1, 1, 0, 3, 2, 2], fill: "$wall" },
    { box: [1, 1, 2, 3, 2, 0.4], fill: "$accent" },
    { box: [5.5, 1.5, 0, 1.5, 1.5, 1], fill: "$wall" },
    { path: [[4, 2, 0.01], [5.5, 2.25, 0.01]], stroke: "$accent", width: 2.5, dash: "5 4" },
    { label: [6.25, 2.25, 1.6], text: "Delivered", fill: "$ink", size: 11 },
  ],
};

const COS = Math.cos(Math.PI / 6), SIN = Math.sin(Math.PI / 6);
const r2 = n => Math.round(n * 100) / 100;

function hexToHsl(h) {
  const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const hue = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hue * 60, s, l];
}
function shadeHex(colour, delta) {
  if (!colour.startsWith("#") || !delta) return colour;
  const short = colour.length < 6, hex = short ? [...colour.slice(1)].map(c => c + c).join("") : colour.slice(1);
  const [h, s, l] = hexToHsl(hex), L = Math.min(1, Math.max(0, l + delta));
  const f = n => { const k = (n + h / 30) % 12, a = s * Math.min(L, 1 - L); return Math.round(255 * (L - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0"); };
  return `#${f(0)}${f(8)}${f(4)}${hex.slice(6)}`;
}

// What each kind of item needs, so a typo is an error here and not a NaN in the drawing.
const SHAPES = { box: 6, tile: 5, label: 3 };
const numbers = (list, count) => Array.isArray(list) && list.length === count && list.every(Number.isFinite);
function validate(scene) {
  const fail = (where, problem) => { throw new Error(`${where}: ${problem}`); };
  const pal = scene.palette ?? {};
  const colour = (value, where) => {
    if (typeof value !== "string" || !value) fail(where, "needs a colour");
    const name = value.startsWith("$") ? value.slice(1) : null;
    if (name !== null && !Object.hasOwn(pal, name)) fail(where, `"${value}" is not in the palette (${Object.keys(pal).join(", ") || "empty"})`);
    const actual = name === null ? value : pal[name];
    if (typeof actual !== "string" || actual.startsWith("$") || actual.startsWith("#") && !/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(actual)) fail(where, `"${actual}" is not a colour`);
  };
  const positive = (value, where) => { if (value !== undefined && !(Number.isFinite(value) && value >= 0)) fail(where, "needs a number, zero or more"); };
  const items = (list, where) => {
    if (!Array.isArray(list) || !list.length) fail(where, "needs at least one item");
    list.forEach((it, i) => {
      const at = `${where}[${i}]${it?.id ? ` (${it.id})` : ""}`;
      const kinds = ["box", "tile", "path", "label", "group"].filter(kind => it?.[kind] !== undefined), kind = kinds[0];
      if (kinds.length !== 1) fail(at, "needs exactly one of box, tile, path, label or group");
      if (kind in SHAPES && !numbers(it[kind], SHAPES[kind])) fail(at, `${kind} needs ${SHAPES[kind]} numbers`);
      if (SHAPES[kind] > 3 && it[kind].slice(3).some(size => size < 0)) fail(at, `${kind} has a negative size`);
      if (kind === "path" && !(Array.isArray(it.path) && it.path.length > 1 && it.path.every(point => numbers(point, 3)))) fail(at, "path needs two or more [x, y, z] points");
      if (kind === "label" && it.text === undefined) fail(at, "label needs text");
      if (kind === "group") items(it.items, `${at}.items`);
      if (kind === "box" && typeof it.fill === "object") for (const face of ["top", "left", "right"]) colour(it.fill?.[face], `${at} fill.${face}`);
      else if (it.fill !== undefined) colour(it.fill, `${at} fill`);
      if (it.stroke !== undefined) colour(it.stroke, `${at} stroke`);
      positive(it.width, `${at} width`); positive(it.size, `${at} size`);
    });
  };
  positive(scene.unit, "unit"); positive(scene.padding, "padding");
  if (scene.stroke) { colour(scene.stroke.color, "stroke.color"); positive(scene.stroke.width, "stroke.width"); }
  for (const [face, delta] of Object.entries(scene.shade ?? {})) if (!Number.isFinite(delta)) fail(`shade.${face}`, "needs a number");
  items(scene.items, "items");
}

export function compile(scene) {
  validate(scene);
  const unit = scene.unit ?? 24, pad = scene.padding ?? 16;
  const shade = { top: 0, left: -0.12, right: -0.24, ...scene.shade };
  const pal = scene.palette ?? {};
  const esc = text => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const col = c => esc(c.startsWith("$") ? pal[c.slice(1)] : c);
  const P = ([x, y, z]) => [(x - y) * COS * unit, (x + y) * SIN * unit - z * unit];
  const stroke = scene.stroke ? ` stroke="${col(scene.stroke.color)}" stroke-width="${scene.stroke.width ?? 1}" stroke-linejoin="round"` : "";
  const shapes = [], pts = [], texts = [];
  const poly = (corners, fill, extra = "") => {
    const p = corners.map(P); pts.push(...p);
    return `<polygon points="${p.map(([a, b]) => `${r2(a)},${r2(b)}`).join(" ")}" fill="${fill}"${stroke}${extra}/>`;
  };
  const faces = fill => typeof fill === "object" ? { top: col(fill.top), left: col(fill.left), right: col(fill.right) }
    : { top: shadeHex(col(fill), shade.top), left: shadeHex(col(fill), shade.left), right: shadeHex(col(fill), shade.right) };
  const attrs = it => `${it.id ? ` id="${esc(it.id)}"` : ""}${it.class ? ` class="${esc(it.class)}"` : ""}`;

  function emit(it) {
    if (it.box) {
      const [x, y, z, w, d, h] = it.box, f = faces(it.fill ?? "#cccccc");
      // Visible faces for a viewer looking from +x,+y: top, the +y face (left) and the +x face (right).
      return `<g${attrs(it)}>` +
        poly([[x, y + d, z], [x + w, y + d, z], [x + w, y + d, z + h], [x, y + d, z + h]], f.left) +
        poly([[x + w, y, z], [x + w, y + d, z], [x + w, y + d, z + h], [x + w, y, z + h]], f.right) +
        poly([[x, y, z + h], [x + w, y, z + h], [x + w, y + d, z + h], [x, y + d, z + h]], f.top) + "</g>";
    }
    if (it.tile) {
      const [x, y, z, w, d] = it.tile;
      return poly([[x, y, z], [x + w, y, z], [x + w, y + d, z], [x, y + d, z]], col(it.fill ?? "#eeeeee"), attrs(it));
    }
    if (it.path) {
      const p = it.path.map(P); pts.push(...p);
      const dAttr = p.map(([a, b], i) => `${i ? "L" : "M"}${r2(a)} ${r2(b)}`).join(" ") + (it.close ? " Z" : "");
      return `<path d="${dAttr}" fill="none" stroke="${col(it.stroke ?? "#000")}" stroke-width="${it.width ?? 2}" stroke-linecap="round" stroke-linejoin="round"${it.dash ? ` stroke-dasharray="${esc(it.dash)}"` : ""}${attrs(it)}/>`;
    }
    if (it.label) {
      const [a, b] = P(it.label), size = it.size ?? 12, anchor = it.anchor ?? "middle"; pts.push([a, b]);
      // The page chooses the face, so this is what a wide one takes: more for a capital, and an em for an arrow or CJK.
      const width = size * [...String(it.text)].reduce((n, c) => n + (c >= "\u2000" ? 1 : /[\p{Lu}mw]/u.test(c) ? 0.8 : 0.6), 0);
      const left = a - width * (anchor === "start" ? 0 : anchor === "end" ? 1 : 0.5);
      texts.push([left, b - size, left + width, b + size * 0.3]);
      return `<text x="${r2(a)}" y="${r2(b)}" fill="${col(it.fill ?? "#000")}" font-size="${size}" text-anchor="${esc(anchor)}" font-family="inherit"${attrs(it)}>${esc(it.text)}</text>`;
    }
    return `<g id="${esc(it.group)}">${order(it.items).map(emit).join("")}</g>`;
  }
  // Draw order: one depth sort across boxes, tiles, paths and groups. For two
  // items that do not intersect, the one entirely on the far side of the other
  // along x, y or z (the viewer sits at +x, +y, +z) draws first. Overlapping
  // footprints with no separating axis fall back to centroid depth. Labels last.
  function bounds(it) {
    if (it.box) { const [x, y, z, w, d, h] = it.box; return [x, x + w, y, y + d, z, z + h]; }
    if (it.tile) { const [x, y, z, w, d] = it.tile; return [x, x + w, y, y + d, z, z]; }
    if (it.path) { const xs = it.path.map(p => p[0]), ys = it.path.map(p => p[1]), zs = it.path.map(p => p[2]);
      return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys), Math.min(...zs), Math.max(...zs)]; }
    const bs = it.group ? it.items.map(bounds).filter(Boolean) : [];   // a group of labels is drawn like a label
    return bs.length ? [0, 1, 2, 3, 4, 5].map(k => (k % 2 ? Math.max : Math.min)(...bs.map(b => b[k]))) : null;
  }
  const screenBox = b => { const c = [];
    for (const x of [b[0], b[1]]) for (const y of [b[2], b[3]]) for (const z of [b[4], b[5]]) c.push(P([x, y, z]));
    const xs = c.map(p => p[0]), ys = c.map(p => p[1]); return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]; };
  const behind = (a, b) => a[1] <= b[0] || a[3] <= b[2] || a[5] <= b[4];
  const depth = b => (b[0] + b[1] + b[2] + b[3] + b[4] + b[5]) / 2;
  function order(items) {
    const nodes = items.map((it, i) => ({ it, i, b: bounds(it) }));
    const labels = nodes.filter(n => !n.b), solid = nodes.filter(n => n.b);
    for (const n of solid) { n.s = screenBox(n.b); n.after = new Set(); n.indeg = 0; n.d = depth(n.b); }
    for (const a of solid) for (const b of solid) {
      if (a === b || a.s[1] <= b.s[0] || b.s[1] <= a.s[0] || a.s[3] <= b.s[2] || b.s[3] <= a.s[2]) continue;
      if (behind(a.b, b.b) && !behind(b.b, a.b) && !a.after.has(b)) { a.after.add(b); b.indeg++; }
    }
    const out = [], left = new Set(solid);
    const pick = list => list.reduce((m, n) => !m || n.d < m.d || (n.d === m.d && n.i < m.i) ? n : m, null);
    while (left.size) {
      const ready = [...left].filter(n => n.indeg === 0);
      const n = pick(ready.length ? ready : [...left]);   // a cycle (interpenetrating items) breaks by depth
      left.delete(n); out.push(n.it);
      for (const m of n.after) m.indeg--;
    }
    return [...out, ...labels.sort((a, b) => a.i - b.i).map(n => n.it)];
  }
  for (const it of order(scene.items)) shapes.push(emit(it));
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const sw = scene.stroke?.width ?? 0;
  let minX = Math.min(...xs) - pad - sw, minY = Math.min(...ys) - pad - sw;
  let w = Math.max(...xs) - Math.min(...xs) + 2 * (pad + sw), h = Math.max(...ys) - Math.min(...ys) + 2 * (pad + sw);
  // A label may use the padding. One whose estimated width needs more than that makes the drawing larger. The page picks the face, so a very wide one can still be cut.
  for (const [left, top, right, bottom] of texts) {
    const dx = Math.max(0, minX - left), dy = Math.max(0, minY - top);
    minX -= dx; minY -= dy;
    w = Math.max(w + dx, right - minX); h = Math.max(h + dy, bottom - minY);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${r2(minX)} ${r2(minY)} ${r2(w)} ${r2(h)}" width="${Math.ceil(w)}" height="${Math.ceil(h)}" role="img">\n  ${shapes.join("\n  ")}\n</svg>\n`;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("iso.mjs")) {
  const args = process.argv.slice(2);
  if (args.includes("--example")) { process.stdout.write(JSON.stringify(EXAMPLE, null, 2) + "\n"); process.exit(0); }
  if (!args.length || args.includes("--help") || args.includes("-h")) { process.stdout.write(HELP); process.exit(args.length ? 0 : 1); }
  try {
    let file, out;
    for (let i = 0; i < args.length; i++) {
      if (args[i] === "-o" || args[i] === "--out") { out = args[++i]; if (!out) throw new Error("--out needs a file name"); }
      else if (args[i].startsWith("-")) throw new Error(`unknown option ${args[i]}`);
      else if (file) throw new Error(`one scene at a time: ${file} and ${args[i]}`);
      else file = args[i];
    }
    if (!file) throw new Error("a scene file is required");
    let scene;
    try { scene = JSON.parse(readFileSync(file, "utf8")); }
    catch (e) { throw new Error(e instanceof SyntaxError ? `${file} is not valid JSON: ${e.message}` : e.message); }
    const svg = compile(scene);
    if (out) writeFileSync(out, svg); else process.stdout.write(svg);
  } catch (e) { process.stderr.write(`iso: ${e.message}\n`); process.exit(1); }
}
