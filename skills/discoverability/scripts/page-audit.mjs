#!/usr/bin/env node
// Audit what search engines, answer engines and share previews actually get
// from a URL: status and redirects, indexability, canonical, metadata, share
// card, structured data, robots rules for search/AI crawlers and the sitemap.
import { gunzipSync } from "node:zlib";

const HELP = `page-audit: what crawlers and link previews see at a URL

Usage:
  node page-audit.mjs <url> [more urls...] [--json]

Checks per URL: redirect chain, status, x-robots-tag and meta robots,
canonical (and whether it points elsewhere), title/description length,
Open Graph and Twitter card tags, og:image reachability, type and size,
JSON-LD blocks that fail to parse, html lang, h1 count, hreflang, and
robots.txt rules for major search and AI crawlers plus sitemap presence.
It reads the HTML the server sends and runs no scripts. A request with no
answer fails after 15 seconds.
Exit code: 0 no errors, 2 errors found or a URL could not be read, 1 bad
arguments.
`;

const argv = process.argv.slice(2);
if (!argv.length || argv.includes("--help") || argv.includes("-h")) { process.stdout.write(HELP); process.exit(argv.length ? 0 : 1); }
function die(msg) { process.stderr.write(`page-audit: ${msg}\n`); process.exit(1); }
const json = argv.includes("--json");
const urls = argv.filter(a => a !== "--json");
if (!urls.length) die("a URL is required");
for (const url of urls) {
  if (url.startsWith("-")) die(`unknown option ${url}`);
  if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) die(`not an http or https URL: ${url}`);
}
const UA = "Mozilla/5.0 (compatible; page-audit/1; +https://github.com/ADWilkinson/astack)";
const CRAWLERS = ["Googlebot", "Bingbot", "OAI-SearchBot", "ChatGPT-User", "GPTBot", "ClaudeBot", "Claude-SearchBot", "Claude-User", "PerplexityBot", "Google-Extended", "Applebot-Extended"];

const get = (url, init = {}) => fetch(url, { signal: AbortSignal.timeout(15_000), ...init, headers: { "user-agent": UA, ...init.headers } });
const why = e => e.name === "TimeoutError" ? "no answer within 15s" : [e.message, e.cause?.code ?? e.cause?.message].filter(Boolean).join(": ");

async function fetchChain(url) {
  const chain = [];
  let current = url;
  for (let i = 0; i < 10; i++) {
    const res = await get(current, { redirect: "manual", headers: { accept: "text/html,*/*" } });
    chain.push(`${res.status} ${current}`);
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) { current = new URL(loc, current).href; continue; }
    return { res, chain, finalUrl: current };
  }
  throw new Error(`redirect loop from ${url}`);
}

const NAMED = { __proto__: null, amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = text => text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w+));/gi, (whole, hex, decimal, name) => {
  if (name) return NAMED[name.toLowerCase()] ?? whole;
  const code = hex ? parseInt(hex, 16) : Number(decimal);
  return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
}).trim();

// A quoted value may hold ">", so a tag ends at the first one outside quotes.
const TAG_REST = `(?:=\\s*"[^"]*"|=\\s*'[^']*'|(?!=\\s*["'])[^>])*`;
function attributes(source) {
  const out = {};
  for (const [, name, double, single, bare] of source.matchAll(/([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>][^\s>]*)))?/g))
    out[name.toLowerCase()] ??= decode(double ?? single ?? bare ?? "");
  return out;
}
const tags = (markup, name) => [...markup.matchAll(new RegExp(`<${name}\\b(${TAG_REST})>`, "gi"))].map(m => attributes(m[1]));

// Split a page into its markup and its scripts in one pass from the top, so that a script inside a comment, or
// "<!--" inside a script, is read the way a browser reads it.
function parse(html) {
  const scripts = [];
  const markup = html.replace(new RegExp(`<!--[\\s\\S]*?-->|<(script|style|svg)\\b(${TAG_REST})>([\\s\\S]*?)</\\1\\s*>`, "gi"), (_, name, rest, body) => {
    if (name?.toLowerCase() === "script") scripts.push({ ...attributes(rest), body });
    return " ";
  });
  return { markup, scripts };
}

// Every directive a search engine obeys: all robots tags together with the header. In the header an agent
// prefix ("otherbot: noindex") limits what follows to that agent.
const SEARCH_AGENTS = ["robots", "googlebot", "bingbot"];
function robotsDirectives(header, meta) {
  const found = meta.filter(m => SEARCH_AGENTS.includes(m.name?.toLowerCase())).flatMap(m => (m.content ?? "").split(","));
  let agent = "robots";
  for (const part of (header ?? "").split(",")) {
    const [, prefix, rest] = /^\s*(?!max-|unavailable_after)([\w-]+)\s*:(.*)$/i.exec(part) ?? [];
    if (prefix) agent = prefix.toLowerCase();
    if (SEARCH_AGENTS.includes(agent)) found.push(rest ?? part);
  }
  return found.map(d => d.trim().toLowerCase()).filter(Boolean);
}

function robotsRules(txt) {
  const groups = []; let cur = null, lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim(); if (!line) continue;
    const [k, ...rest] = line.split(":"); const key = k.trim().toLowerCase(), val = rest.join(":").trim();
    // Only the product token counts: "Googlebot/2.1" is googlebot.
    if (key === "user-agent") { if (!lastWasAgent) groups.push(cur = { agents: [], rules: [] }); cur.agents.push(/^(?:\*|[a-z_-]+)/i.exec(val)?.[0].toLowerCase()); lastWasAgent = true; }
    else { lastWasAgent = false; if (cur && (key === "allow" || key === "disallow")) cur.rules.push({ allow: key === "allow", path: val }); }
  }
  return groups;
}
function allowed(groups, agent, path) {
  // Groups that name the same agent are one group (RFC 9309, 2.2.1); "*" applies only when none names it.
  const rulesFor = name => groups.filter(g => g.agents.includes(name));
  const named = rulesFor(agent.toLowerCase()), applies = named.length ? named : rulesFor("*");
  let best = null;
  for (const r of applies.flatMap(g => g.rules)) {
    if (!r.path) continue;
    const re = new RegExp("^" + r.path.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"));
    if (re.test(path) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
  }
  return best ? best.allow : true;
}

const MAX_SITEMAPS = 20;
const sameUrl = (a, b) => { const plain = u => (URL.canParse(u) ? new URL(u).href : u).replace(/\/$/, ""); return plain(a) === plain(b); };
// Look for a URL in the named sitemaps, following an index to its children, until it turns up.
async function findInSitemaps(declared, url) {
  const queue = [...new Set(declared)], read = [], failed = [];
  let found = false, locs = 0;
  while (queue.length && !found && read.length + failed.length < MAX_SITEMAPS) {
    const at = queue.shift();
    try {
      const r = await get(at);
      if (!r.ok) { failed.push(`${at} (HTTP ${r.status})`); continue; }
      const bytes = Buffer.from(await r.arrayBuffer());
      const xml = (bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes).toString("utf8");
      const entries = [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)/gi)].map(m => decode(m[1]));
      read.push(at);
      if (/<sitemapindex\b/i.test(xml)) queue.push(...entries.filter(entry => URL.canParse(entry) && !read.includes(entry)));
      else { locs += entries.length; found = entries.some(entry => sameUrl(entry, url)); }
    } catch (e) { failed.push(`${at} (${why(e)})`); }
  }
  return { read, failed, locs, found, unread: found ? 0 : queue.length };
}

async function audit(url) {
  const errors = [], warnings = [], facts = {};
  const { res, chain, finalUrl } = await fetchChain(url);
  const { markup, scripts } = parse(await res.text());
  facts.chain = chain; facts.status = res.status; facts.finalUrl = finalUrl;
  if (chain.length > 2) warnings.push(`${chain.length - 1} redirects before the final page`);
  if (res.status >= 400) errors.push(`final status ${res.status}`);
  const xr = res.headers.get("x-robots-tag");
  const meta = tags(markup, "meta"), links = tags(markup, "link"), m = {};
  for (const t of meta) { const key = (t.property ?? t.name)?.toLowerCase(); if (key && t.content !== undefined) m[key] ??= t.content; }
  const robotsMeta = meta.filter(t => SEARCH_AGENTS.includes(t.name?.toLowerCase()) && t.content).map(t => t.content).join(", ");
  facts.robots = [xr && `header: ${xr}`, robotsMeta && `meta: ${robotsMeta}`].filter(Boolean).join("; ") || "indexable (no directives)";
  const directives = robotsDirectives(xr, meta);
  if (directives.some(d => d === "noindex" || d === "none")) errors.push("noindex directive present");
  if (directives.some(d => d === "nosnippet" || /^max-snippet:\s*0$/.test(d))) warnings.push("snippet restricted: answer engines and results get little or no text");

  const rel = name => links.filter(t => t.rel?.toLowerCase().split(/\s+/).includes(name));
  const canonicals = [...new Set(rel("canonical").map(t => t.href).filter(Boolean))], canonical = canonicals[0];
  facts.canonical = canonical && URL.canParse(canonical, finalUrl) ? new URL(canonical, finalUrl).href : null;
  if (!canonical) warnings.push("no canonical link");
  else if (canonicals.length > 1) warnings.push(`${canonicals.length} different canonical links; search engines may ignore them all: ${canonicals.join(", ")}`);
  else if (!facts.canonical) warnings.push(`canonical is not a URL: ${canonical}`);
  else if (facts.canonical.replace(/\/$/, "") !== finalUrl.replace(/\/$/, "")) warnings.push(`canonical points elsewhere: ${facts.canonical}`);

  const title = decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(markup)?.[1]?.replace(/\s+/g, " ") ?? "");
  facts.title = title || null; facts.description = m.description ?? null;
  if (!title) errors.push("missing <title>"); else if (title.length > 65) warnings.push(`title ${title.length} chars (likely truncated past ~60)`); else if (title.length < 15) warnings.push(`title only ${title.length} chars`);
  if (!m.description) warnings.push("missing meta description"); else if (m.description.length > 170 || m.description.length < 50) warnings.push(`meta description ${m.description.length} chars (aim ~70-160)`);
  const lang = tags(markup, "html")[0]?.lang;
  facts.lang = lang || null; if (!lang) warnings.push("no html lang attribute");
  const h1 = tags(markup, "h1").length; facts.h1 = h1;
  if (h1 === 0) warnings.push("no <h1> in server HTML (client-rendered pages give crawlers less)"); if (h1 > 1) warnings.push(`${h1} <h1> elements`);
  const textLen = markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().length;
  facts.serverTextChars = textLen; if (textLen < 400) warnings.push(`only ${textLen} chars of text in server HTML; content may be client-rendered`);

  const og = Object.fromEntries(Object.entries(m).filter(([k]) => k.startsWith("og:") || k.startsWith("twitter:")));
  facts.share = og;
  for (const k of ["og:title", "og:description", "og:image", "og:url"]) if (!m[k]) (k === "og:image" ? errors : warnings).push(`missing ${k}`);
  if (!m["twitter:card"]) warnings.push("missing twitter:card (X falls back to a small or no preview)");
  else if (m["twitter:card"] !== "summary_large_image" && m["og:image"]) warnings.push(`twitter:card is ${m["twitter:card"]}; use summary_large_image for a full-width card`);
  if (m["og:image"]) {
    if (!/^https:\/\//i.test(m["og:image"])) warnings.push(`og:image is not an absolute https URL: ${m["og:image"]}`);
    try {
      const img = new URL(m["og:image"], finalUrl).href;
      const r = await get(img);
      const buf = new Uint8Array(await r.arrayBuffer());
      const type = r.headers.get("content-type") ?? "";
      facts.ogImage = { url: img, status: r.status, type, bytes: buf.length, ...imageSize(buf) };
      if (r.status >= 400) errors.push(`og:image returns ${r.status}`);
      if (!/image\/(png|jpe?g|webp|gif)/.test(type)) warnings.push(`og:image content-type ${type || "missing"}`);
      if (buf.length > 5 * 1024 * 1024) warnings.push(`og:image ${(buf.length / 1048576).toFixed(1)} MB (some previewers give up above ~5 MB)`);
      if (facts.ogImage.width && (facts.ogImage.width < 1200 || Math.abs(facts.ogImage.width / facts.ogImage.height - 1.91) > 0.15))
        warnings.push(`og:image ${facts.ogImage.width}x${facts.ogImage.height}; 1200x630 renders cleanly everywhere`);
    } catch (e) { errors.push(`og:image fetch failed: ${why(e)}`); }
  }

  facts.jsonLd = [];
  for (const { body } of scripts.filter(s => /^application\/ld\+json\b/i.test(s.type ?? ""))) {
    try { const data = JSON.parse(body); const items = [].concat(data["@graph"] ?? data); facts.jsonLd.push(...items.map(x => x["@type"]).flat()); }
    catch { errors.push("a JSON-LD block does not parse"); }
  }
  const hreflang = rel("alternate").filter(t => t.hreflang).map(t => `${t.hreflang} ${t.href}`);
  if (hreflang.length) facts.hreflang = hreflang;

  const { origin, pathname, search } = new URL(finalUrl);
  try {
    const r = await get(`${origin}/robots.txt`);
    const txt = r.ok ? await r.text() : "";
    facts.robotsTxt = r.ok ? "present" : `HTTP ${r.status}`;
    // No file means no rules, but a server error means "stay out" until it recovers (RFC 9309, 2.3.1.4).
    const down = r.status >= 500 || r.status === 429;
    const groups = down ? [{ agents: ["*"], rules: [{ allow: false, path: "/" }] }] : robotsRules(txt);
    facts.crawlers = Object.fromEntries(CRAWLERS.map(c => [c, allowed(groups, c, pathname + search) ? "allowed" : "blocked"]));
    if (down) errors.push(`robots.txt returns HTTP ${r.status}: crawlers treat the whole site as disallowed until it answers`);
    else if (facts.crawlers.Googlebot === "blocked") errors.push("robots.txt blocks Googlebot for this path");
    if (!down) for (const c of ["OAI-SearchBot", "Claude-SearchBot", "PerplexityBot", "Bingbot"]) if (facts.crawlers[c] === "blocked") warnings.push(`robots.txt blocks ${c}: excluded from that engine's answers`);
    const declared = [...txt.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map(x => x[1]);
    const map = await findInSitemaps(declared.length ? declared : [`${origin}/sitemap.xml`], finalUrl);
    facts.sitemap = map.read.length ? `${map.read[0]}${map.read.length > 1 ? ` and ${map.read.length - 1} more` : ""} (${map.locs} URLs)` : `none: ${map.failed.join(", ")}`;
    if (!map.read.length) warnings.push("no sitemap found");
    else {
      if (map.failed.length) warnings.push(`sitemap could not be read: ${map.failed.join(", ")}`);
      if (!map.found) warnings.push(map.unread ? `URL not found in the first ${MAX_SITEMAPS} sitemap files (${map.unread} not read)` : `URL not found in ${declared.length ? "the sitemaps robots.txt declares" : "/sitemap.xml"}`);
    }
  } catch (e) { warnings.push(`robots/sitemap check failed: ${why(e)}`); }
  return { url, errors, warnings, facts };
}

function imageSize(b) {
  if (b[0] === 0x89 && b[1] === 0x50) return { width: (b[16] << 24 | b[17] << 16 | b[18] << 8 | b[19]) >>> 0, height: (b[20] << 24 | b[21] << 16 | b[22] << 8 | b[23]) >>> 0 };
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i < b.length - 9;) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1], len = b[i + 2] << 8 | b[i + 3];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: b[i + 5] << 8 | b[i + 6], width: b[i + 7] << 8 | b[i + 8] };
      i += 2 + len;
    }
  }
  if (String.fromCharCode(b[0], b[1], b[2], b[3]) === "RIFF" && String.fromCharCode(b[8], b[9], b[10], b[11]) === "WEBP") {
    const kind = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (kind === "VP8X") return { width: 1 + (b[24] | b[25] << 8 | b[26] << 16), height: 1 + (b[27] | b[28] << 8 | b[29] << 16) };
    if (kind === "VP8 ") return { width: (b[26] | b[27] << 8) & 0x3fff, height: (b[28] | b[29] << 8) & 0x3fff };
    if (kind === "VP8L") { const bits = b[21] | b[22] << 8 | b[23] << 16 | b[24] << 24;
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }; }
  }
  return {};
}

let failed = false;
const results = [];
for (const url of urls) {
  try { const r = await audit(url); results.push(r); if (r.errors.length) failed = true; }
  catch (e) { results.push({ url, errors: [`could not audit: ${why(e)}`], warnings: [], facts: {} }); failed = true; }
}
if (json) process.stdout.write(JSON.stringify(results, null, 2) + "\n");
else for (const r of results) {
  const f = r.facts, out = [`\n${r.url}`];
  if (f.chain) out.push(`  ${f.chain.join("  ->  ")}`);
  if (f.title !== undefined) out.push(`  title: ${f.title ?? "-"}`, `  description: ${f.description ?? "-"}`, `  robots: ${f.robots}`, `  canonical: ${f.canonical ?? "-"}`, `  lang: ${f.lang ?? "-"}  h1: ${f.h1}  server text: ${f.serverTextChars} chars`);
  if (f.ogImage) out.push(`  og:image: ${f.ogImage.status} ${f.ogImage.type} ${f.ogImage.width ?? "?"}x${f.ogImage.height ?? "?"} ${Math.round(f.ogImage.bytes / 1024)} KB`);
  if (f.jsonLd) out.push(`  json-ld: ${f.jsonLd.length ? f.jsonLd.join(", ") : "none"}`);
  if (f.crawlers) out.push(`  crawlers: ${Object.entries(f.crawlers).map(([k, v]) => v === "blocked" ? `${k} BLOCKED` : k).join(", ")}`);
  if (f.sitemap) out.push(`  sitemap: ${f.sitemap}`);
  for (const e of r.errors) out.push(`  ERROR ${e}`);
  for (const w of r.warnings) out.push(`  warn  ${w}`);
  process.stdout.write(out.join("\n") + "\n");
}
process.exit(failed ? 2 : 0);
