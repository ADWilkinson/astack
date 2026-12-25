#!/usr/bin/env node
// Print an HTML document to PDF and check every page before anyone opens it:
// content that runs off or is cut inside a sheet, a page count that differs
// from the sheets authored, text too small to read on paper, fonts and files
// that failed to load.
// Dependency-free: drives a local Chrome/Chromium over the DevTools Protocol.
// Requires Node 22+ (global WebSocket).
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { launch, pageUrl, sleep } from "./chrome.mjs";

const HELP = `pdf: print an HTML document to PDF and gate every page

Usage:
  node pdf.mjs <url-or-file> [options]

The document contract: each sheet is one element matching --page (default
".page"), sized to the paper, with "@page { size: A4; margin: 0 }" (or the
size you print) and "break-after: page" on every sheet but the last.

Options:
  --out FILE        The PDF to write (default: <name>.pdf beside the source)
  --pages DIR       Where the per-page PNGs go (default: <out dir>/pages)
  --page SELECTOR   Element that is one sheet (default: .page)
  --min-pt N        Smallest text allowed, in points (default: 7)
  --scale N         Device scale factor of the page PNGs (default: 1)
  --wait MS         Settle time after fonts are ready (default: 300)
  --json            Print a JSON report

Checks:
  overflow  an element or line of text that runs past its sheet, which print
            would cut or push onto an unplanned page. Mark a deliberate
            full-bleed element with data-bleed.
  clip      text cut off by a box inside the sheet that hides its overflow
  count     the PDF has a different number of pages than the document authored
  type      text that renders under --min-pt points, after any scaling
  fonts     a webfont that failed to load
  page      console errors, uncaught exceptions, failed requests

Exit codes: 0 passed; 1 findings (fix and run again); 2 the check could not run
(bad arguments, no browser, a page that would not load, no sheets found).
Exit 2 is never a pass. Set CHROME_PATH to choose the browser.
`;

class Unchecked extends Error {}

function parse(argv) {
  const o = { target: "", out: "", pages: "", page: ".page", minPt: 7, scale: 1, wait: 300, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = () => { const x = argv[++i]; if (x === undefined) throw new Unchecked(`${a} needs a value`); return x; };
    if (a === "--help" || a === "-h") { process.stdout.write(HELP); process.exit(0); }
    else if (a === "--out") o.out = v();
    else if (a === "--pages") o.pages = v();
    else if (a === "--page") o.page = v();
    else if (a === "--min-pt") o.minPt = Number(v());
    else if (a === "--scale") o.scale = Number(v());
    else if (a === "--wait") o.wait = Number(v());
    else if (a === "--json") o.json = true;
    else if (a.startsWith("-")) throw new Unchecked(`unknown option ${a}`);
    else if (!o.target) o.target = a;
    else throw new Unchecked(`unexpected argument ${a}`);
  }
  if (!o.target) throw new Unchecked("give a URL or an HTML file (see --help)");
  if (!(o.minPt > 0) || !(o.scale > 0) || !(o.wait >= 0)) throw new Unchecked("--min-pt, --scale and --wait take positive numbers");
  o.target = pageUrl(o.target);
  const file = o.target.startsWith("file:") ? fileURLToPath(o.target) : "";
  const path = file || new URL(o.target).pathname;
  o.stem = basename(path, extname(path)) || "document";
  if (!o.out) o.out = join(file ? dirname(file) : "", `${o.stem}.pdf`);
  if (!o.pages) o.pages = join(dirname(resolve(o.out)), "pages");
  return o;
}

// Runs in the page under print media: measures each sheet without changing layout.
const INSPECT = (selector, minPx) => `(() => {
  let sheets;
  try { sheets = [...document.querySelectorAll(${JSON.stringify(selector)})]; }
  catch { return { error: "selector" }; }
  const label = el => el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") +
    (typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\\s+/).slice(0, 2).join(".") : "");
  // Not shown covers an ancestor that print hides or fades out. A display: contents element has no box but its text prints.
  const shown = (el, s) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || s.display === "contents";
  // The boxes that cut off what runs past them, from the element outwards. A plain static box does not hold an absolute
  // child, only a holder or the page holds a fixed one, and display: contents has no box.
  const holder = s => [s.transform, s.translate, s.rotate, s.scale, s.perspective, s.filter, s.backdropFilter].some(v => v && v !== "none")
    || /transform|translate|rotate|scale|perspective|filter/.test(s.willChange) || /paint|layout|strict|content/.test(s.contain) || s.contentVisibility === "auto";
  const hiding = el => { const boxes = []; let free = ""; for (let up = el; up; up = up.parentElement) {
    const s = getComputedStyle(up);
    if (s.display === "contents" || (free && !holder(s) && (s.position === "static" || free === "fixed"))) continue;
    if (s.overflowX !== "visible" || s.overflowY !== "visible") boxes.push(up);
    free = /absolute|fixed/.exec(s.position)?.[0] ?? "";
  } return boxes; };
  // A 1px one holds words for a screen reader. Print never shows them, so none of them is cut.
  const spoken = el => hiding(el).some(up => { const b = up.getBoundingClientRect(); return b.width <= 1 && b.height <= 1; });
  const past = (r, box) => r.width > 0 && r.height > 0 && (r.bottom > box.bottom + 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.left < box.left - 1);
  // How much larger or smaller the element paints than its CSS size says. Read from the transforms, because the
  // width of a rotated label is its height.
  const scaleOf = el => {
    if (el instanceof SVGGraphicsElement && el.getScreenCTM) { const m = el.getScreenCTM(); return m ? Math.hypot(m.a, m.b) : 1; }
    let scale = 1;
    for (let up = el; up; up = up.parentElement) {
      const s = getComputedStyle(up);
      if (s.transform !== "none") { const m = new DOMMatrixReadOnly(s.transform); scale *= Math.hypot(m.a, m.b); }
      scale *= (parseFloat(s.scale) || 1) * (Number(s.zoom) || 1);
    }
    return scale;
  };
  const out = sheets.map((sheet, i) => {
    const box = sheet.getBoundingClientRect();
    const spill = [], clip = [], small = [], flagged = new Set();
    for (const el of sheet.querySelectorAll("*")) {
      const s = getComputedStyle(el);
      if (!shown(el, s) || el.closest("[data-bleed]") || spoken(el)) continue;
      // Boxes: an image, table or block that leaves the sheet. Report the outermost only.
      if (past(el.getBoundingClientRect(), box) && ![...flagged].some(f => f.contains(el))) {
        flagged.add(el);
        const r = el.getBoundingClientRect();
        spill.push(label(el) + " (" + Math.round(r.width) + "x" + Math.round(r.height) + "px)");
        continue;
      }
      const own = [...el.childNodes].filter(c => c.nodeType === 3 && c.textContent.trim());
      if (!own.length) continue;
      const words = own.map(c => c.textContent).join(" ").trim().replace(/\\s+/g, " ").slice(0, 40);
      // The lines of its own text. A glyph box overhangs a line set tighter than the font, so the line is what counts.
      const lead = parseFloat(s.lineHeight);
      const rects = own.flatMap(c => { const range = document.createRange(); range.selectNodeContents(c); return [...range.getClientRects()]; }).map(r => {
        const over = Math.max(0, (r.height - (lead || r.height)) / 2);
        return { left: r.left, right: r.right, width: r.width, top: r.top + over, bottom: r.bottom - over, height: r.height - 2 * over };
      });
      if (![...flagged].some(f => f.contains(el)) && rects.some(r => past(r, box))) spill.push(label(el) + ' "' + words + '"');
      // Text cut by a box between it and the sheet that hides its overflow.
      for (const up of el instanceof SVGElement ? [] : hiding(el)) {
        if (up.contains(sheet)) break;
        const ub = up.getBoundingClientRect();
        if (rects.some(r => past(r, ub))) {
          clip.push(label(el) + ' "' + words + '" is cut by ' + label(up)); break; }
      }
      const size = parseFloat(s.fontSize) * scaleOf(el);
      if (size < ${minPx} - 0.05) small.push(label(el) + ' "' + words + '" renders at ' + (size * 0.75).toFixed(1) + "pt");
    }
    return { index: i + 1, x: box.left + scrollX, y: box.top + scrollY, width: box.width, height: box.height,
      spill: [...new Set(spill)].slice(0, 6), clip: [...new Set(clip)].slice(0, 6), small: [...new Set(small)].slice(0, 6) };
  });
  const faces = document.fonts ? [...document.fonts].filter(f => f.status === "error").map(f => f.family.replace(/^["']|["']$/g, "")) : [];
  return { sheets: out, faces: [...new Set(faces)] };
})()`;

async function run(browser, o) {
  const cdp = await browser.page(), { issues } = cdp;
  try {
    await cdp.send("Emulation.setEmulatedMedia", { media: "print" });
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 1600, deviceScaleFactor: o.scale, mobile: false });
    const { late, status } = await cdp.open(o.target);
    if (status >= 400) throw new Unchecked(`page returned HTTP ${status}`);
    if (late) throw new Unchecked("page did not finish loading within 20s");
    await cdp.fontsReady();
    await sleep(o.wait);

    const inspect = () => cdp.evaluate(INSPECT(o.page, o.minPt / 0.75));
    let page = await inspect();
    if (!page || page.error) throw new Unchecked(`--page is not a valid selector: ${o.page}`);
    if (!page.sheets.length) throw new Unchecked(`no element matches ${o.page}; mark each sheet or pass --page`);
    // Print lays the document out at the sheet's width, so measure it there:
    // a width media query must not show the gate a layout print never uses.
    const width = Math.ceil(page.sheets[0].width);
    if (width > 0 && width !== 1200) {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width, height: 1600, deviceScaleFactor: o.scale, mobile: false });
      await sleep(100);
      page = await inspect();
    }
    mkdirSync(o.pages, { recursive: true });
    // Images from an earlier, longer run would be read as pages of this one. The folder can hold other documents'
    // pages too, such as report-summary-01.png beside report-01.png, so match only names this one writes.
    for (const f of readdirSync(o.pages))
      if (f.startsWith(`${o.stem}-`) && /^\d{2,}\.png$/.test(f.slice(o.stem.length + 1))) rmSync(join(o.pages, f), { force: true });

    const findings = [], add = (check, message) => findings.push({ check, message });
    const files = [];
    for (const s of page.sheets) {
      const file = join(o.pages, `${o.stem}-${String(s.index).padStart(2, "0")}.png`);
      writeFileSync(file, await cdp.screenshot({ format: "png", captureBeyondViewport: true,
        clip: { x: s.x, y: s.y, width: s.width, height: s.height, scale: 1 } }));
      files.push(file);
      for (const w of s.spill) add("overflow", `page ${s.index}: ${w} runs off the sheet`);
      for (const w of s.clip) add("clip", `page ${s.index}: ${w}`);
      for (const w of s.small) add("type", `page ${s.index}: ${w}, under ${o.minPt}pt`);
    }
    const pdf = await cdp.send("Page.printToPDF", { printBackground: true, preferCSSPageSize: true });
    const bytes = Buffer.from(pdf.data, "base64");
    writeFileSync(o.out, bytes);
    const printed = (bytes.toString("latin1").match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? []).length;
    if (!printed) throw new Unchecked("could not count the pages of the PDF");
    if (printed !== page.sheets.length)
      add("count", `the PDF has ${printed} page(s) and the document authored ${page.sheets.length}; a sheet is the wrong size, spills, or lacks a page break`);
    for (const f of page.faces) add("fonts", `webfont failed to load: ${f}`);
    for (const e of [...new Set(issues.console)].slice(0, 5)) add("page", `console: ${e}`);
    for (const e of [...new Set(issues.requests)].slice(0, 5)) add("page", `request failed: ${e}`);
    return { pdf: o.out, bytes: bytes.length, authored: page.sheets.length, printed, pages: files, findings };
  } finally { cdp.close(); }
}

async function main() {
  let o;
  try { o = parse(process.argv.slice(2)); }
  catch (e) { process.stderr.write(`pdf: ${e.message}\n`); process.exit(2); }
  const browser = await launch({ name: "pdf", exitCode: 2, flags: ["--font-render-hinting=none"] });
  mkdirSync(dirname(resolve(o.out)), { recursive: true });
  let r;
  try { r = await run(browser, o); }
  finally { await browser.close(); }
  const passed = !r.findings.length;
  if (o.json) process.stdout.write(JSON.stringify({ target: o.target, passed, ...r }, null, 2) + "\n");
  else {
    process.stdout.write(`${r.pdf}: ${r.printed} page(s), ${Math.round(r.bytes / 1024)} KB\n`);
    for (const f of r.pages) process.stdout.write(`  ${f}\n`);
    for (const f of r.findings) process.stdout.write(`    ${f.check}: ${f.message}\n`);
    process.stdout.write(passed ? "pdf: pass, now read every page image\n" : "pdf: findings, fix and run again\n");
  }
  process.exitCode = passed ? 0 : 1;
}

main().catch(e => { process.stderr.write(`pdf: could not check: ${e.message}\n`); process.exit(2); });
