#!/usr/bin/env node
// Render a page or asset at each size and fail it on what a reviewer would
// otherwise have to catch by eye: fonts that silently fell back, copy that is
// not the copy that was asked for, clipped or cropped text, and colours or
// faces outside the brand tokens.
// Dependency-free: drives a local Chrome/Chromium over the DevTools Protocol.
// Requires Node 22+ (global WebSocket).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { launch, pageUrl, rgba, sleep } from "./chrome.mjs";

const HELP = `render-gate: render at each size and gate fonts, copy, clipping and brand tokens

Usage:
  node render-gate.mjs <url-or-file> [options]

Options:
  --size WxH           Render size in CSS px; repeat for several (default: 1440x900).
                       Each size is a fresh load, so the layout recomposes.
  --canvas             The render is a card, slide or frame, not a page: text
                       past any edge fails, and a size under 768 wide is not
                       laid out as a phone. Assumed for an .svg file. Without
                       it, a render taller than its size is a page that scrolls.
  --theme light|dark   Colour scheme to emulate (default: light)
  --scale N            Device scale factor of the PNGs (default: 1)
  --out DIR            Where the PNGs go (default: ./renders)
  --name NAME          File stem (default: the target's base name)
  --design FILE        DESIGN.md (YAML front matter), tokens .json or .css. Every
                       painted colour must match a token and every font a listed face.
  --fonts A,B          Families that must actually paint somewhere on the render
  --expect TEXT        Copy that must appear exactly as rendered text; repeatable
  --expect-file FILE   One expected line of copy per non-empty line
  --tolerance N        RGB distance still counted as a token colour (default: 12)
  --wait MS            Settle time after fonts are ready (default: 300)
  --json               Print a JSON report

Checks, per size:
  fonts    a face that fell back to another font, a webfont that failed to
           load, a --fonts family that never painted, a face not in --design
  copy     an --expect line missing from the rendered text, or in the page but
           painted invisibly (opacity 0, clipped away)
  clip     text cut off by a box around it, or cropped by the canvas edge when
           the render does not scroll (cards, slides, frames, an SVG file)
  colour   a painted text, background, border, fill, stroke or gradient colour
           more than --tolerance away from every --design token
  page     console errors, uncaught exceptions, failed requests

Exit codes: 0 passed; 1 findings (fix and run again); 2 the check could not run
(bad arguments, unreadable --design, no browser, a page that would not load).
Exit 2 is never a pass. Set CHROME_PATH to choose the browser.
`;

const GENERIC = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-sans-serif", "ui-serif",
  "ui-monospace", "ui-rounded", "math", "emoji", "fangsong", "-apple-system", "blinkmacsystemfont", "inherit", "initial"]);
// How a DESIGN.md that has no fontFamily entries names a face (`text: Inter`), and what those keys hold when it is not one.
const FACE_KEY = /^(?:font|face|display|headings?|headline|titles?|body|text|base|ui|sans|serif|mono|code)$/i;
const STYLE = /^(?:none|thin|light|regular|normal|medium|semibold|bold|black|tight|uppercase|sentence)$/i;
const SIZE = /^-?[\d.]+[a-z%]*$/i;
// Names a face without saying which: `{fonts.body}`, `*body`, `Inter and Georgia`.
const UNCLEAR = /^(?:var\(|[{*&$])|\s(?:and|or|[&+/|])\s/;

class Unchecked extends Error {}

function parse(argv) {
  const o = { target: "", sizes: [], theme: "light", scale: 1, out: "renders", name: "", design: "", fonts: [], expect: [],
    tolerance: 12, wait: 300, canvas: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = () => { const x = argv[++i]; if (x === undefined) throw new Unchecked(`${a} needs a value`); return x; };
    if (a === "--help" || a === "-h") { process.stdout.write(HELP); process.exit(0); }
    else if (a === "--size") {
      const m = /^(\d+)x(\d+)$/.exec(v());
      if (!m || m[1] === "0" || m[2] === "0" || /^0/.test(m[1]) || /^0/.test(m[2])) throw new Unchecked("--size takes WxH, e.g. 1200x630");
      o.sizes.push({ width: Number(m[1]), height: Number(m[2]) });
    }
    else if (a === "--theme") { o.theme = v(); if (!["light", "dark"].includes(o.theme)) throw new Unchecked("--theme is light or dark"); }
    else if (a === "--scale") o.scale = Number(v());
    else if (a === "--out") o.out = v();
    else if (a === "--name") o.name = v();
    else if (a === "--design") o.design = v();
    else if (a === "--fonts") o.fonts.push(...v().split(",").map(s => s.trim()).filter(Boolean));
    else if (a === "--expect") o.expect.push(v());
    else if (a === "--expect-file") {
      const f = v();
      if (!existsSync(f)) throw new Unchecked(`--expect-file not found: ${f}`);
      o.expect.push(...readFileSync(f, "utf8").split("\n").map(s => s.trim()).filter(Boolean));
    }
    else if (a === "--tolerance") o.tolerance = Number(v());
    else if (a === "--wait") o.wait = Number(v());
    else if (a === "--canvas") o.canvas = true;
    else if (a === "--json") o.json = true;
    else if (a.startsWith("-")) throw new Unchecked(`Unknown option ${a}`);
    else if (o.target) throw new Unchecked(`Give one target per run; "${a}" is a second one`);
    else o.target = a;
  }
  if (!o.target) throw new Unchecked("Give a URL or file to render. See --help.");
  if (!o.sizes.length) o.sizes.push({ width: 1440, height: 900 });
  if (!(o.scale > 0) || !(o.tolerance >= 0) || !(o.wait >= 0)) throw new Unchecked("--scale, --tolerance and --wait must be positive numbers");
  if (!o.name) o.name = basename(o.target.replace(/[?#].*$/, "")).replace(extname(o.target.replace(/[?#].*$/, "")), "") || "render";
  o.target = pageUrl(o.target);
  o.canvas ||= /\.svg(?:[?#]|$)/i.test(o.target);
  return o;
}

const norm = s => s.toLowerCase().replace(/["']/g, "").replace(/\b(variable|vf|var)\b/g, "").replace(/[\s_-]+/g, "");
const lead = family => (family.split(",").map(f => f.trim().replace(/^["']+|["']+$/g, "")).find(Boolean) ?? "");
// "Futura 700" and "Futura (headings only)" name Futura.
const plain = face => face.replace(/\s+(?:\(.*|[1-9]00\b.*)$/, "");
const sameFamily = (a, b) => { const x = norm(a), y = norm(b); return !!x && x === y; };
// PostScript names carry a style suffix ("Fraunces-SemiBold"); the family is its prefix.
const samePostScript = (ps, family) => { const x = norm(ps.split("-")[0]), y = norm(family); return !!x && x === y; };

// The font stacks in a typography block: its fontFamily entries, or its plain ones (`text: Inter`) when it has none.
// Plain entries hold other things too (`numerals: tabular`), so it takes a clear face to start the font check. Once there
// is one they all count, because half a list would fail a sound page.
function typographyStacks(block) {
  const entries = block
    .replace(/:[ \t]*\n((?:[ \t]*-[ \t]+[^:\n]+(?:\n|$))+)/g, (_, items) => `: ${items.trim().split(/\s*\n\s*/).map(item => item.replace(/^-\s+/, "")).join(", ")}\n`)
    .replace(/\{([^{}\n]*:[^{}\n]*)\}/g, (_, map) => `\n  ${map.split(/,(?=\s*["']?[\w-]+["']?\s*:)/).map(pair => pair.trim()).join("\n  ")}`);
  const all = [...entries.matchAll(/^[ \t]+["']?([\w-]+)["']?:[ \t]+(\S.*)$/gm)]
    .map(([, key, value]) => [key, value.replace(/\s+#.*$/, "").replace(/^\[\s*|\s*\]$/g, "").trim()]);
  const families = all.filter(([key]) => /^(?:font-?)?family$/i.test(key));
  const isFace = ([key, stack]) => {
    const face = plain(lead(stack)), generic = GENERIC.has(stack.split(",").at(-1).replace(/["']/g, "").trim().toLowerCase());
    return /^\p{L}/u.test(face) && !GENERIC.has(face.toLowerCase()) && !STYLE.test(face) && !/\s\p{Ll}/u.test(face)
      && (generic || ((FACE_KEY.test(key) || /^["']/.test(stack)) && /^\p{Lu}/u.test(face) && !/\d(?:px|rem|em|pt|%)/.test(stack)));
  };
  return (families.length ? families : all.some(isFace) ? all : []).map(([, stack]) => stack);
}

// Brand tokens: the colours written in the token source, and the lead face of each font stack.
function readDesign(file) {
  if (!existsSync(file)) throw new Unchecked(`--design not found: ${file}`);
  const raw = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  const fm = /^---\n([\s\S]*?)\n---/.exec(raw);
  const source = extname(file).toLowerCase() === ".md" ? (fm ? fm[1] : "") : raw;
  const colors = [...new Set([...source.matchAll(/#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|color)\([^()]*\)/gi)].map(m => m[0].toLowerCase()))];
  const typo = /(?:^|\n)typography:\s*\n((?:[ \t]+.*\n?)*)/.exec(source);
  const stacks = typo ? typographyStacks(typo[1]) : [];
  for (const m of source.matchAll(/(?:font-family|--font[\w-]*)\s*:\s*([^;}\n]+)/gi)) stacks.push(m[1]);
  for (const m of source.matchAll(/"(?:fontFamily|family|font)"\s*:\s*\[?\s*"([^"]+)"/g)) stacks.push(m[1]);
  const fonts = new Set();
  let unclear = false;
  for (const stack of stacks) {
    const variable = /^\s*["']?var\(\s*(--[\w-]+)/.exec(stack)?.[1];
    const f = lead((variable && new RegExp(`${variable}\\s*:\\s*([^;}\\n]+)`).exec(source)?.[1]) || stack);
    if (!f || GENERIC.has(f.toLowerCase()) || STYLE.test(f) || SIZE.test(f)) continue;
    if (UNCLEAR.test(f)) unclear = true;
    else fonts.add(f).add(plain(f));
  }
  if (unclear) fonts.clear();
  if (!colors.length && !fonts.size) throw new Unchecked(`--design has no colour or font tokens: ${file}`);
  return { colors, fonts: [...fonts] };
}

// Runs in the page: tags every visible element that paints its own text and
// reports what the checks need, without changing layout.
const INSPECT = (card, tokens) => `(() => {
  const vw = innerWidth, vh = innerHeight, svg = !document.body;
  const canvas = ${card} || document.documentElement.scrollHeight <= vh + 1;
  // Nothing inside these paints: see-through, clipped away, or a visually hidden
  // box (sr-only: 1px with a clip), which is for screen readers and not the render.
  const unpainted = new Map();
  const hidden = el => {
    if (!el) return false;
    if (!unpainted.has(el)) {
      const s = getComputedStyle(el), r = el.getBoundingClientRect();
      unpainted.set(el, Number(s.opacity) < 0.01 || (s.clip && s.clip !== "auto") || /inset\\((?:50|100)%/.test(s.clipPath)
        || (s.overflow !== "visible" && (r.width <= 1 || r.height <= 1)) || hidden(el.parentElement));
    }
    return unpainted.get(el);
  };
  const visible = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    return r.width > 1 && r.height > 1 && s.visibility !== "hidden" && s.display !== "none" && !hidden(el); };
  const name = el => el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") +
    (typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\\s+/).slice(0, 2).join(".") : "");
  const text = [], clipped = [], truncated = [], cropped = [], paints = [];
  const rgba = ${rgba};
  const paint = (el, prop, value) => { if (!value || value === "none" || value.startsWith("url(") || value === "transparent") return;
    paints.push({ el: name(el), prop, value, rgba: rgba(value) }); };
  const COLOUR = /(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|color|color-mix)\\((?:[^()]|\\([^()]*\\))*\\)|#[0-9a-f]{3,8}\\b/gi;
  // A box cuts text when part of it shows and part does not. Text wholly outside a box is hidden, not cut, and a
  // scroller only cuts a canvas, which nobody can scroll. Lines are compared, not glyph boxes: those overhang a tight line.
  const cutBy = (el, s) => {
    const trim = Number.parseFloat(s.lineHeight), lines = [];
    for (const c of el.childNodes) if (c.nodeType === 3 && c.textContent.trim()) {
      const range = document.createRange(); range.selectNodeContents(c);
      for (const r of range.getClientRects()) {
        const over = Math.max(0, (r.height - (trim || r.height)) / 2);
        if (r.width > 0) lines.push({ left: r.left, right: r.right, top: r.top + over, bottom: r.bottom - over });
      }
    }
    const cuts = mode => mode === "hidden" || mode === "clip" || (canvas && mode !== "visible");
    let placed = "";
    for (let up = el; up && up !== document.body && up !== document.documentElement; up = up.parentElement) {
      const us = getComputedStyle(up);
      // An absolute or fixed box ignores the overflow of every box it is not placed against.
      if (placed && us.transform === "none" && (placed === "fixed" || us.position === "static")) continue;
      placed = us.position === "absolute" || us.position === "fixed" ? us.position : "";
      const x = cuts(us.overflowX), y = cuts(us.overflowY), b = up.getBoundingClientRect();
      if (lines.every(l => (!x || (l.left >= b.left - 1 && l.right <= b.right + 1)) && (!y || (l.top >= b.top - 1 && l.bottom <= b.bottom + 1)))) continue;
      if (lines.every(l => (x && (l.right <= b.left || l.left >= b.right)) || (y && (l.bottom <= b.top || l.top >= b.bottom)))) { unpainted.set(el, true); return null; }
      // A line clamp or ellipsis is a deliberate truncation; it only fails when it cuts required copy.
      return { up, deliberate: (us.webkitLineClamp !== "none" && us.webkitLineClamp !== "") || us.textOverflow === "ellipsis" };
    }
    return null;
  };
  let n = 0;
  for (const el of document.querySelectorAll(svg ? "*" : "body, body *")) {
    if (!visible(el) || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(el.tagName)) continue;
    const s = getComputedStyle(el);
    const own = [...el.childNodes].some(c => c.nodeType === 3 && c.textContent.trim());
    if (own) {
      el.setAttribute("data-render-gate", String(n++));
      const words = [...el.childNodes].filter(c => c.nodeType === 3).map(c => c.textContent).join(" ").trim().replace(/\\s+/g, " ").slice(0, 40);
      text.push({ id: n - 1, el: name(el), sample: words, family: s.fontFamily, letters: /[\\p{L}\\p{N}]/u.test(words) });
      const cut = cutBy(el, s);
      if (cut) (cut.deliberate ? truncated : clipped).push({ by: cut.up === el ? "its box" : name(cut.up), where: name(el) + ' "' + words + '"',
        full: (cut.up.innerText ?? cut.up.textContent).replace(/\\s+/g, " ") });
      if (canvas) {
        const range = document.createRange(); range.selectNodeContents(el);
        for (const r of range.getClientRects()) if (r.width > 0 && (r.left < -0.5 || r.top < -0.5 || r.right > vw + 0.5 || r.bottom > vh + 0.5)) {
          cropped.push(name(el) + ' "' + words + '"'); break; }
      }
      if (!(el instanceof SVGElement)) paint(el, "color", s.color);
    }
    for (const prop of ["backgroundColor", "borderTopColor", "borderRightColor", "borderBottomColor", "borderLeftColor", "outlineColor"]) {
      const side = prop.replace("Color", "Width");
      if (prop !== "backgroundColor" && !(parseFloat(s[side]) > 0)) continue;
      if (prop === "outlineColor" && s.outlineStyle === "none") continue;
      paint(el, prop, s[prop]);
    }
    if (s.backgroundImage.includes("gradient")) for (const m of s.backgroundImage.matchAll(COLOUR)) paint(el, "gradient", m[0]);
    // Groups and definitions carry a fill without painting one, and a line has no inside to fill.
    if (el instanceof SVGGeometryElement || el instanceof SVGTextContentElement)
      for (const prop of ["fill", "stroke"]) if (!(prop === "fill" && el instanceof SVGLineElement)) paint(el, prop, s[prop]);
  }
  const faces = document.fonts ? [...document.fonts].map(f => ({ family: f.family.replace(/^["']|["']$/g, ""), status: f.status })) : [];
  // The words in the page, then again without the ones that paint invisibly.
  const copy = () => {
    if (!svg) return document.body.innerText;
    const found = [], walk = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
    for (let t; (t = walk.nextNode());) if (t.parentElement.closest("text") && getComputedStyle(t.parentElement).visibility !== "hidden") found.push(t.textContent);
    return found.join(" ");
  };
  const rendered = copy();
  for (const el of document.querySelectorAll(svg ? "*" : "body *")) if (hidden(el)) {
    el.style.setProperty("transition", "none", "important"); el.style.setProperty("visibility", "hidden", "important"); }
  const tokens = ${JSON.stringify(tokens)}.filter(c => CSS.supports("color", c)).map(rgba);
  // The face a page gets without asking for one. Linux paints another in its place, and no page is wrong for that.
  const bare = document.documentElement.appendChild(document.createElementNS(document.documentElement.namespaceURI, svg ? "g" : "i"));
  bare.style.setProperty("font-family", "initial", "important");
  const standard = getComputedStyle(bare).fontFamily;
  bare.remove();
  return { canvas, svg, standard, text, clipped: clipped.slice(0, 8), truncated, cropped: cropped.slice(0, 8), paints, faces, tokens, rendered, seen: copy(),
    width: vw, height: document.documentElement.scrollHeight };
})()`;

async function renderOne(browser, o, design, size) {
  const cdp = await browser.page(), { issues } = cdp;
  try {
    await cdp.send("DOM.enable"); await cdp.send("CSS.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: size.width, height: size.height, deviceScaleFactor: o.scale, mobile: size.width < 768 && !o.canvas });
    await cdp.send("Emulation.setEmulatedMedia", { features: [
      { name: "prefers-color-scheme", value: o.theme }, { name: "prefers-reduced-motion", value: "reduce" }] });
    const { late, status } = await cdp.open(o.target);
    if (status >= 400) throw new Unchecked(`page returned HTTP ${status}`);
    if (late) throw new Unchecked("page did not finish loading within 20s");
    await cdp.fontsReady();
    await sleep(o.wait);

    const file = join(o.out, `${o.name}-${size.width}x${size.height}${o.theme === "dark" ? "-dark" : ""}.png`);
    writeFileSync(file, await cdp.screenshot());

    const page = await cdp.evaluate(INSPECT(o.canvas, design?.colors ?? []));
    const findings = [];
    const add = (check, message) => findings.push({ check, message });

    // Fonts: ask Chrome which platform font painted each text run.
    const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
    const { nodeIds } = await cdp.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector: "[data-render-gate]" });
    const painted = new Set(), fellBack = new Map(), offBrand = new Map();
    const loadedFaces = new Set(page.faces.filter(f => f.status === "loaded").map(f => norm(f.family)));
    for (const f of page.faces.filter(f => f.status === "error")) add("fonts", `webfont "${f.family}" failed to load`);
    for (const [i, nodeId] of nodeIds.entries()) {
      const t = page.text[i];
      if (!t) continue;
      const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
      for (const f of fonts) painted.add(f.familyName);
      const want = lead(t.family);
      // Emoji and lone symbols (arrows, flags) borrow a system face by design; judge runs with letters or digits.
      if (!want || GENERIC.has(want.toLowerCase()) || !t.letters) continue;
      const glyphs = fonts.reduce((sum, f) => sum + f.glyphCount, 0);
      // A loaded webfont paints under its own internal name, so count its custom glyphs as the face.
      const own = loadedFaces.has(norm(want)) ? fonts.filter(f => f.isCustomFont) : [];
      const matched = fonts.filter(f => own.includes(f) || sameFamily(f.familyName, want) || (f.postScriptName && samePostScript(f.postScriptName, want)));
      const matchedGlyphs = matched.reduce((sum, f) => sum + f.glyphCount, 0);
      if (matchedGlyphs) painted.add(want);
      // A few glyphs from another face (an emoji, a missing symbol) is normal; most of the run is not.
      if (glyphs && matchedGlyphs < glyphs * 0.5 && t.family !== page.standard) {
        const by = fonts.slice().sort((a, b) => b.glyphCount - a.glyphCount)[0]?.familyName ?? "another font";
        if (!fellBack.has(want)) fellBack.set(want, `${t.el} "${t.sample}" painted in ${by}`);
      }
      if (design?.fonts.length && !design.fonts.some(d => sameFamily(d, want)) && !offBrand.has(want)) offBrand.set(want, `${t.el} "${t.sample}"`);
    }
    for (const [want, where] of fellBack) add("fonts", `"${want}" fell back: ${where}`);
    for (const [want, where] of offBrand) add("fonts", `"${want}" is not a face in ${o.design}: ${where}`);
    for (const f of o.fonts) if (![...painted].some(p => sameFamily(p, f))) add("fonts", `"${f}" never painted (painted: ${[...painted].join(", ") || "nothing"})`);

    // Copy: exact text, whitespace-insensitive. An SVG places each line itself, with no space between them to compare.
    const flat = text => text.replace(/\s+/g, page.svg ? "" : " ");
    const rendered = flat(page.rendered), seen = flat(page.seen);
    for (const line of o.expect) {
      const want = flat(line);
      if (!rendered.includes(want)) add("copy", `missing or changed: "${line}"`);
      else if (!seen.includes(want)) add("copy", `in the page but not visible: "${line}"`);
      else for (const t of page.truncated) if (flat(t.full).includes(want)) add("clip", `required copy is truncated: ${t.where}`);
    }

    for (const c of page.clipped) add("clip", `text cut off by ${c.by}: ${c.where}`);
    for (const c of page.cropped) add("clip", `text cropped by the canvas edge: ${c}`);

    if (design?.colors.length) {
      const off = new Map();
      for (const p of page.paints) {
        if (!p.rgba || p.rgba[3] === 0) continue;
        const rgb = p.rgba.slice(0, 3);
        const near = Math.min(...page.tokens.map(c => Math.hypot(c[0] - rgb[0], c[1] - rgb[1], c[2] - rgb[2])));
        if (near > o.tolerance) {
          const key = `rgb(${rgb.join(", ")})`;
          if (!off.has(key)) off.set(key, `${p.prop} on ${p.el}`);
        }
      }
      for (const [rgb, where] of [...off].slice(0, 10)) add("colour", `${rgb} is not a token: ${where}`);
      if (off.size > 10) add("colour", `${off.size - 10} more off-token colours`);
    }

    for (const e of [...new Set(issues.console)].slice(0, 5)) add("page", `console: ${e}`);
    for (const e of [...new Set(issues.requests)].slice(0, 5)) add("page", `request failed: ${e}`);
    const notes = [page.width > size.width ? `laid out ${page.width}px wide as a phone does without a viewport tag; add the tag, or pass --canvas for a card, slide or frame`
      : page.canvas ? null : `${page.height}px tall, so checked as a page that scrolls; for a card, slide or frame pass --canvas`,
      design && !design.fonts.length ? `fonts not compared with ${o.design}: no face, or one that points somewhere else` : null];
    const note = notes.filter(Boolean).join("; ") || null;
    return { size: `${size.width}x${size.height}`, file, canvas: page.canvas, painted: [...painted], findings, note };
  } finally { cdp.close(); }
}

async function main() {
  let o;
  try { o = parse(process.argv.slice(2)); }
  catch (e) { process.stderr.write(`render-gate: ${e.message}\n`); process.exit(2); }
  const design = o.design ? readDesign(o.design) : null;
  const browser = await launch({ name: "render-gate", exitCode: 2, flags: ["--font-render-hinting=none"] });
  mkdirSync(o.out, { recursive: true });
  const renders = [];
  try { for (const size of o.sizes) renders.push(await renderOne(browser, o, design, size)); }
  finally { await browser.close(); }
  const passed = renders.every(r => !r.findings.length);
  if (o.json) process.stdout.write(JSON.stringify({ target: o.target, theme: o.theme, passed, renders }, null, 2) + "\n");
  else {
    for (const r of renders) {
      process.stdout.write(`${r.size}: ${r.file}${r.findings.length ? `  ${r.findings.length} finding(s)` : "  pass"}\n`);
      for (const f of r.findings) process.stdout.write(`    ${f.check}: ${f.message}\n`);
      if (r.note) process.stdout.write(`    note: ${r.note}\n`);
    }
    process.stdout.write(passed ? "render-gate: pass\n" : "render-gate: findings, fix and run again\n");
  }
  process.exitCode = passed ? 0 : 1;
}

main().catch(e => { process.stderr.write(`render-gate: could not check: ${e.message}\n`); process.exit(2); });
