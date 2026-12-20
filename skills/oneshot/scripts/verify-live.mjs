#!/usr/bin/env node
// Prove what a URL is actually serving: the expected revision and/or the
// changed content, fetched past caches, polled until the rollout lands.
const HELP = `verify-live: is the deployed target serving this change?

Usage:
  node verify-live.mjs <url> [--expect SHA] [--contains TEXT]... [--absent TEXT]...
                       [--version-path PATH]... [--poll SECONDS] [--json]

  --expect SHA         Revision that must appear (prefix >= 7 chars) in a response
                       header or body of the URL or a version endpoint. A site
                       that shows a shorter SHA passes when it is the start of
                       this one and stands alone
  --contains TEXT      Text the page must contain (repeatable)
  --absent TEXT        Text the page must no longer contain (repeatable)
                       Both read the HTML as sent and as a person sees it:
                       entities decoded, comments and tags dropped
  --version-path PATH  Extra endpoint to search for the revision (repeatable).
                       Always tried: /version, /api/version, /version.json,
                       /api/health, /health, /.well-known/version
  --poll SECONDS       Keep retrying until everything passes or time runs out.
                       A request with no answer fails after 10 seconds
  --json               Machine-readable result

Exit code: 0 verified, 2 not (yet) serving or unreachable, 1 bad arguments,
which includes an empty value: an unset variable must not turn a check off.
Each request adds a unique query parameter and no-cache headers, which busts
caches keyed on the query string; CDNs and ISR caches that ignore it can still
serve a stale page, so the cache headers seen are reported. After a merge,
expect the commit that was deployed (often the merge or squash commit on the
base branch), not the PR's head commit.
`;

const argv = process.argv.slice(2);
if (!argv.length || argv.includes("--help") || argv.includes("-h")) { process.stdout.write(HELP); process.exit(argv.length ? 0 : 1); }
function die(msg) { process.stderr.write(`verify-live: ${msg}\n`); process.exit(1); }
const o = { url: "", expect: "", contains: [], absent: [], paths: [], poll: 0, json: false };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i], v = () => {
    const x = argv[++i];
    if (x === undefined || x.startsWith("--")) die(`${a} needs a value`);
    if (!x.trim()) die(`${a} got an empty value; is the variable set?`);
    return x;
  };
  if (a === "--expect") o.expect = v().trim().toLowerCase();
  else if (a === "--contains") o.contains.push(v());
  else if (a === "--absent") o.absent.push(v());
  else if (a === "--version-path") o.paths.push(v());
  else if (a === "--poll") { o.poll = Number(v()); if (!Number.isFinite(o.poll) || o.poll < 0) die("--poll needs a number of seconds"); }
  else if (a === "--json") o.json = true;
  else if (a.startsWith("--")) die(`unknown option ${a}`);
  else if (o.url) die(`one URL at a time: ${o.url} and ${a}`);
  else o.url = a;
}
if (!/^https?:\/\//i.test(o.url) || !URL.canParse(o.url)) die(o.url ? `not an http or https URL: ${o.url}` : "a URL is required");
if (o.expect && o.expect.length < 7) die("--expect needs at least 7 characters of the SHA");

const CACHE_HEADERS = ["age", "cache-control", "x-vercel-cache", "x-vercel-id", "cf-cache-status", "x-cache", "etag", "last-modified", "server", "x-nf-request-id", "fly-request-id"];
const VERSION_PATHS = ["/version", "/api/version", "/version.json", "/api/health", "/health", "/.well-known/version"];

async function get(url) {
  const u = new URL(url);
  u.searchParams.set("__verify", Date.now().toString(36));
  const res = await fetch(u, { redirect: "follow", signal: AbortSignal.timeout(10_000),
    headers: { "cache-control": "no-cache", pragma: "no-cache", "user-agent": "verify-live/1" } });
  const body = await res.text();
  return { status: res.status, finalUrl: res.url.replace(/[?&]__verify=[^&]+/, ""), headers: Object.fromEntries(res.headers), body };
}

// Where the revision sits in some text: all of it, or a shorter SHA that is the start of it.
function locate(text, sha) {
  const at = text.toLowerCase().indexOf(sha);
  if (at >= 0) return { at, length: sha.length };
  if (!/^[0-9a-f]+$/.test(sha)) return null;
  for (const m of text.matchAll(new RegExp(`(?<![0-9a-f])${sha.slice(0, 7)}[0-9a-f]*(?![0-9a-f])`, "gi")))
    if (sha.startsWith(m[0].toLowerCase())) return { at: m.index, length: m[0].length };
  return null;
}
function findSha(resp, sha) {
  for (const [k, v] of Object.entries(resp.headers)) if (locate(v, sha)) return `header ${k}`;
  const hit = locate(resp.body, sha);
  return hit ? `body: …${resp.body.slice(Math.max(0, hit.at - 40), hit.at + hit.length + 10).replace(/\s+/g, " ")}…` : null;
}

const NAMED = { __proto__: null, amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
  mdash: "—", ndash: "–", hellip: "…", middot: "·", copy: "©", reg: "®", trade: "™", pound: "£", euro: "€", times: "×", rarr: "→" };
const decode = text => text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w+));/gi, (whole, hex, decimal, name) => {
  if (name) return NAMED[name.toLowerCase()] ?? whole;
  const code = hex ? parseInt(hex, 16) : Number(decimal);
  return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});
const INLINE = /<\/?(?:a|abbr|b|bdi|bdo|cite|code|data|del|dfn|em|i|ins|kbd|label|mark|q|s|samp|small|span|strong|sub|sup|time|u|var|wbr)\b[^>]*>/gi;
const tidy = text => text.replace(/\s+/g, " ");
// The HTML as sent, then as read. React splits a sentence with comments, HTML escapes its punctuation and
// inline tags cut it up, so the same words can be on the page and missing from the source.
function readings(body) {
  const joined = body.replace(/<!--[\s\S]*?-->/g, "");
  return [body, tidy(decode(joined)), tidy(decode(joined.replace(INLINE, "").replace(/<[^>]*>/g, " ")))];
}

async function attempt() {
  const page = await get(o.url);
  const result = { url: o.url, finalUrl: page.finalUrl, status: page.status,
    cache: Object.fromEntries(CACHE_HEADERS.filter(h => page.headers[h]).map(h => [h, page.headers[h]])),
    revision: null, contains: {}, absent: {}, failures: [] };
  if (page.status >= 400) result.failures.push(`HTTP ${page.status}`);
  const [sent, ...read] = readings(page.body);
  const shows = t => sent.includes(t) || read.some(text => text.includes(tidy(t)));
  for (const t of o.contains) { result.contains[t] = shows(t); if (!result.contains[t]) result.failures.push(`missing "${t}"`); }
  for (const t of o.absent) { result.absent[t] = !shows(t); if (!result.absent[t]) result.failures.push(`still contains "${t}"`); }
  if (o.expect) {
    let where = findSha(page, o.expect);
    if (!where) {
      const origin = new URL(page.finalUrl).origin;
      const found = await Promise.all([...new Set([...o.paths, ...VERSION_PATHS])].map(async p => {
        try {
          const r = await get(new URL(p, origin).href), hit = r.status < 400 && findSha(r, o.expect);
          return hit && `${p} ${hit}`;
        } catch { return null; /* endpoint absent or unreachable */ }
      }));
      where = found.find(Boolean) ?? null;
    }
    result.revision = where;
    if (!where) result.failures.push(`revision ${o.expect.slice(0, 12)} not found in headers, body or version endpoints`);
  }
  return result;
}

const deadline = Date.now() + o.poll * 1000;
let result, tries = 0;
// Connection errors during a deploy swap are expected; keep polling until the deadline.
for (;;) {
  tries++;
  try { result = await attempt(); }
  catch (e) {
    const why = e.name === "TimeoutError" ? "no answer within 10s" : [e.message, e.cause?.code ?? e.cause?.message].filter(Boolean).join(": ");
    result = { url: o.url, finalUrl: o.url, status: 0, cache: {}, revision: null, contains: {}, absent: {}, failures: [`request failed (${why})`] };
  }
  if (!result.failures.length || Date.now() >= deadline) break;
  await new Promise(r => setTimeout(r, Math.min(15000, 3000 * tries, Math.max(0, deadline - Date.now()))));
}

result.attempts = tries;
result.verified = result.failures.length === 0;
if (o.json) process.stdout.write(JSON.stringify(result, null, 2) + "\n");
else {
  const lines = [`${result.verified ? "SERVING" : "NOT SERVING"} ${result.finalUrl} (HTTP ${result.status}, ${tries} attempt${tries > 1 ? "s" : ""})`];
  if (result.revision) lines.push(`  revision found: ${result.revision}`);
  for (const [k, v] of Object.entries(result.cache)) lines.push(`  ${k}: ${v}`);
  for (const f of result.failures) lines.push(`  !! ${f}`);
  if (!o.expect && !o.contains.length && !o.absent.length) lines.push("  note: no --expect/--contains given; this only proves the URL responds");
  process.stdout.write(lines.join("\n") + "\n");
}
process.exit(result.verified ? 0 : 2);
