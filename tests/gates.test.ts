// Checks an agent treats as proof: each case here once passed, failed or hung when it should not have.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { node as run, parsed, script } from "./helpers";

const temp = mkdtempSync(resolve(tmpdir(), "astack-gates-"));
afterAll(() => rmSync(temp, { recursive: true, force: true }));
const node = (args: string[], env?: Record<string, string>, cwd = temp) => run(args, cwd, env);

const full = "3f9c2ab71d0e4c5a9b8d7e6f5a4b3c2d1e0f9a8b";
const html = (body: string, headers: Record<string, string> = {}, head = "") =>
  new Response(`<!doctype html><html lang="en"><head>${head}</head><body>${body}</body></html>`, { headers: { "content-type": "text/html", ...headers } });
let server: ReturnType<typeof Bun.serve>, base = "";
const pages: Record<string, (request: Request) => Response | Promise<Response>> = {
  "/": () => html(`<p>Don&#x27;t wait for the <b>old</b> plan</p><p>Terms &amp; Conditions</p><p>Price: <!-- -->5<!-- --> USD</p>`),
  "/short/": () => html("<p>Welcome</p>", { "x-release": `web-${full.slice(0, 7)}` }),
  "/other/": () => html("<p>Welcome</p>", { "x-release": `web-${full.slice(0, 7)}0` }),
  "/silent": () => new Promise(() => {}),
};
const card = (extra: string) => `<title>A page title of a sensible length</title><meta property="og:image" content="${base}/og.png">${extra}`;
const audited: Record<string, string> = {
  "/audit/none": `<meta name="robots" content="max-image-preview:large, none">`,
  "/audit/second-tag": `<meta name="robots" content="index, follow"><meta name="robots" content="noindex">`,
  "/audit/commented": `<!-- <meta name="robots" content="noindex"> --><meta name="robots" content="max-image-preview:none">`,
  "/audit/quoted": `<meta data-name="robots" name="description" content="Convert A > B in one step, with the fee shown before you confirm the sale.">`,
  "/audit/bare-type": `<script type=application/ld+json>{nope</script>`,
  "/audit/canonical": `<link rel="canonical" href="https://">`,
  "/audit/relative-image": `<meta property="og:image" content="/og.png">`,
  "/audit/pricing": "",
  "/audit/second-map": "",
  "/audit/list": "",
  "/audit/members": "",
};
for (const [path, head] of Object.entries(audited)) pages[path] = () => html(`<h1>A</h1>`, {}, path === "/audit/relative-image" ? head : card(head));
Object.assign(pages, {
  "/og.png": () => new Response(new Uint8Array([0x89, 0x50]), { headers: { "content-type": "image/png" } }),
  "/audit/other-bot": () => html("<h1>A</h1>", { "x-robots-tag": "otherbot: noindex" }, card("")),
  "/robots.txt": () => new Response(`User-agent: *\nContent-Signal: search=yes\nAllow: /\n\nUser-agent: *\nDisallow: /audit/members\nDisallow: /audit/list?page=\n\nSitemap: ${base}/map-1.xml\nSitemap: ${base}/map-2.xml.gz\n`),
  "/map-1.xml": () => new Response(`<urlset><url><loc>${base}/audit/pricing-old</loc></url></urlset>`),
  "/map-2.xml.gz": () => new Response(Bun.gzipSync(Buffer.from(`<urlset><url><loc>${base}/audit/second-map</loc></url></urlset>`))),
});
beforeAll(() => {
  server = Bun.serve({ port: 0, idleTimeout: 0, fetch: request => pages[new URL(request.url).pathname]?.(request) ?? new Response("not found", { status: 404 }) });
  base = `http://localhost:${server.port}`;
});
afterAll(() => server.stop(true));

const live = script("ship", "verify-live.mjs");

test("verify-live refuses an empty value, a bad URL and a second URL instead of passing or polling", async () => {
  for (const [args, reason] of [[["--expect", ""], "empty value"], [["--contains", ""], "empty value"], [["--absent", " "], "empty value"], [[`${base}/short/`], "one URL at a time"]] as const) {
    const r = await node([live, `${base}/`, ...args]);
    expect([r.code, r.out]).toEqual([1, ""]);
    expect(r.err).toContain(reason);
  }
  const started = Date.now();
  const bad = await node([live, "not-a-url", "--poll", "8"]);
  expect(bad.code).toBe(1);
  expect(Date.now() - started).toBeLessThan(5000);
});

test("verify-live compares with what a reader sees, in both directions", async () => {
  const shown = ["Don't wait for the old plan", "Terms & Conditions", "Price: 5 USD"];
  expect((await node([live, `${base}/`, ...shown.flatMap(text => ["--contains", text])])).code).toBe(0);
  for (const text of shown) {
    const r = await node([live, `${base}/`, "--absent", text]);
    expect({ text, code: r.code }).toEqual({ text, code: 2 });
  }
  expect((await node([live, `${base}/`, "--contains", "Don't wait for the new plan"])).code).toBe(2);
});

test("verify-live accepts a short SHA that is the start of the expected one, and no other commit", async () => {
  const ok = parsed(await node([live, `${base}/short/`, "--expect", full, "--json"]));
  expect(ok).toMatchObject({ verified: true, revision: "header x-release" });
  expect((await node([live, `${base}/other/`, "--expect", full])).code).toBe(2);
});

test("verify-live gives up on a server that never answers", async () => {
  const r = await node([live, `${base}/silent`, "--poll", "1", "--json"]);
  expect(r.code).toBe(2);
  expect(parsed(r).failures).toEqual(["request failed (no answer within 10s)"]);
}, 40_000);

const audit = script("discoverability", "page-audit.mjs");
const read = async (...paths: string[]) => {
  const r = await node([audit, ...paths.map(path => base + path), "--json"]);
  return { code: r.code, results: parsed(r) as { url: string; errors: string[]; warnings: string[]; facts: any }[] };
};

test("page-audit reads every robots directive and only the ones that apply", async () => {
  const { results } = await read("/audit/none", "/audit/second-tag", "/audit/commented", "/audit/other-bot");
  expect(results.map(r => r.errors.includes("noindex directive present"))).toEqual([true, true, false, false]);
});

test("page-audit applies robots.txt the way RFC 9309 says: groups merge and the query counts", async () => {
  const { code, results } = await read("/audit/members", "/audit/list", "/audit/list?page=2");
  expect(code).toBe(2);
  expect(results.map(r => r.facts.crawlers.Googlebot)).toEqual(["blocked", "allowed", "blocked"]);
  const down = Bun.serve({ port: 0, fetch: request => new URL(request.url).pathname === "/robots.txt" ? new Response("busy", { status: 503 }) : html("<h1>A</h1>") });
  try {
    const r = await node([audit, `http://localhost:${down.port}/`, "--json"]);
    expect(r.code).toBe(2);
    expect(parsed(r)[0].errors.join("\n")).toContain("robots.txt returns HTTP 503");
    expect(parsed(r)[0].facts.crawlers.Googlebot).toBe("blocked");
  } finally { down.stop(true); }
});

test("page-audit reads attributes as a browser does and keeps going past a bad URL", async () => {
  const { results: [quoted, bare, canonical, relative] } = await read("/audit/quoted", "/audit/bare-type", "/audit/canonical", "/audit/relative-image");
  expect(quoted.facts.description).toBe("Convert A > B in one step, with the fee shown before you confirm the sale.");
  expect(bare.errors).toContain("a JSON-LD block does not parse");
  expect(canonical.warnings).toContain("canonical is not a URL: https://");
  expect(canonical.facts.lang).toBe("en");
  expect(relative.warnings).toContain("og:image is not an absolute https URL: /og.png");
});

test("page-audit looks in every declared sitemap for exactly this URL", async () => {
  const { results: [near, second] } = await read("/audit/pricing", "/audit/second-map");
  expect(near.warnings).toContain("URL not found in the sitemaps robots.txt declares");
  expect(second.warnings.join("\n")).not.toContain("URL not found");
  expect(second.facts.sitemap).toBe(`${base}/map-1.xml and 1 more (2 URLs)`);
});

test("page-audit refuses arguments it cannot use instead of reporting nothing wrong", async () => {
  for (const args of [["--json"], [`${base}/`, "--jsno"], ["not-a-url"]]) {
    const r = await node([audit, ...args]);
    expect({ args, code: r.code, out: r.out }).toEqual({ args, code: 1, out: "" });
  }
  expect((await node([audit, "http://127.0.0.1:9/"])).code).toBe(2);
});

// A stand-in for the GitHub CLI: it answers from a scenario file and steps through a list, one entry per read.
const bin = resolve(temp, "bin"), state = script("ship", "pr-state.mjs");
beforeAll(() => {
  mkdirSync(bin);
  writeFileSync(resolve(bin, "gh"), `#!/usr/bin/env node
const { readFileSync, writeFileSync, existsSync } = require("node:fs");
const file = process.env.GH_SCENARIO, args = process.argv.slice(2).join(" ");
const reads = JSON.parse(readFileSync(file, "utf8")), count = file + ".count";
const n = existsSync(count) ? Number(readFileSync(count, "utf8")) : 0;
const fail = text => { process.stderr.write(text); process.exit(1); };
const starts = args.startsWith("pr view") || /api repos\\S+\\/pulls\\/\\d+$/.test(args);
if (args.startsWith("pr view")) writeFileSync(count, String(n + 1));
const read = reads[Math.min(starts ? n : Math.max(0, n - 1), reads.length - 1)];
const now = Date.now(), ago = s => new Date(now - s * 1000).toISOString();
const pr = { number: 7, url: "https://github.com/acme/next.js/pull/7", headRefOid: "a".repeat(40), headRefName: "fix", baseRefName: "main", baseRefOid: "b".repeat(40),
  isDraft: false, state: "OPEN", mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", reviewDecision: "", updatedAt: ago(read.quiet ?? 3600) };
const checks = read.checks ?? [], threads = (read.comments ?? []).map((url, i) => ({ id: "t" + i, isResolved: false, isOutdated: false, path: "a.ts", line: 1, originalLine: 1,
  comments: { totalCount: 1, nodes: [{ author: { login: "reviewer" }, body: "Please check this", url, createdAt: ago(604800) }] } }));
let out;
if (args.startsWith("pr view")) { if (read.limited) fail("API rate limit exceeded"); out = pr; }
else if (args.startsWith("api graphql")) out = { data: { repository: { pullRequest: {
  commits: { nodes: [{ commit: { oid: pr.headRefOid, statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: checks.map(([name, status, conclusion, age, workflow = "CI", event = "push"]) => ({ __typename: "CheckRun", name, status, conclusion,
    startedAt: age === null ? null : ago(age), detailsUrl: "https://example.com", isRequired: false, checkSuite: { workflowRun: { databaseId: 1, event, workflow: { name: workflow } } } })) } } } }] },
  reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: threads } } } } };
else if (args.endsWith("/pulls/7")) out = { html_url: pr.url, number: 7, state: "open", merged: false, draft: false, mergeable: true, mergeable_state: "clean", head: { sha: pr.headRefOid, ref: "fix" }, base: { sha: pr.baseRefOid, ref: "main" } };
else if (args.includes("/check-runs")) out = { check_runs: checks.map(([name, status, conclusion, age], i) => ({ name, status: status.toLowerCase(), conclusion: conclusion?.toLowerCase() ?? null, started_at: ago(age), html_url: "", details_url: "https://github.com/acme/next.js/actions/runs/" + i + "/job/1" })) };
else if (args.includes("/actions/runs")) out = { workflow_runs: checks.map(([, , , , workflow = "CI", event = "push"], i) => ({ id: i, name: workflow, event })) };
else if (args.includes("/status")) out = { statuses: [] };
else fail("not found");
process.stdout.write(JSON.stringify(out));
`, { mode: 0o755 });
});
let scenarios = 0;
type Read = { checks?: (string | number | null)[][]; quiet?: number; comments?: string[]; limited?: boolean };
async function pr(reads: Read | Read[], args: string[] = ["7"], env: Record<string, string> = {}, cwd?: string) {
  const file = resolve(temp, `scenario-${++scenarios}.json`);
  writeFileSync(file, JSON.stringify([reads].flat()));
  return node([state, ...args], { PATH: `${bin}:${process.env.PATH}`, GH_SCENARIO: file, XDG_STATE_HOME: resolve(temp, "state", String(scenarios)), ...env }, cwd);
}
const failed = ["test", "COMPLETED", "FAILURE", 600], passed = ["test", "COMPLETED", "SUCCESS", 60];

test("pr-state counts the newest run of a check, not the worst", async () => {
  const cases: [string, Read, number, string][] = [
    ["re-run passed", { checks: [passed, failed] }, 0, "READY: no blockers on this head\n"],
    ["superseded run cancelled", { checks: [["test", "COMPLETED", "CANCELLED", 600], passed] }, 0, "READY"],
    ["re-run failed", { checks: [["test", "COMPLETED", "SUCCESS", 600], ["test", "COMPLETED", "FAILURE", 60]] }, 2, "1 failing check(s)"],
    ["re-run queued", { checks: [failed, ["test", "QUEUED", null, null]] }, 2, "1 pending check(s)"],
    ["another workflow's job of the same name", { checks: [passed, [...failed, "Nightly"]] }, 2, "FAIL Nightly / test (push)"],
    ["the same workflow on another event", { checks: [passed, [...failed, "CI", "pull_request"]] }, 2, "FAIL CI / test (pull_request)"],
  ];
  for (const [name, read, code, text] of cases) {
    const r = await pr(read);
    expect({ name, code: r.code, err: r.err }).toEqual({ name, code, err: "" });
    expect(r.out).toContain(text);
  }
});

test("pr-state waits for checks that have not reported yet, and says when none ran", async () => {
  const early = await pr({ quiet: 5 });
  expect(early.code).toBe(2);
  expect(early.out).toContain("checks: none reported");
  expect(early.out).toContain("no check has reported on this head yet");
  const none = await pr({ quiet: 3600 });
  expect(none.code).toBe(0);
  expect(none.out).toContain("READY: no blockers on this head; no checks ran");
});

test("pr-state --watch does not report old comments as new when GraphQL comes back", async () => {
  const old = "https://github.com/acme/next.js/pull/7#discussion_r1", watch = ["7", "--repo", "acme/next.js", "--watch", "--interval", "0.05", "--timeout", "3"];
  const recovered = await pr([{ checks: [passed], limited: true }, { checks: [passed], comments: [old] }], watch);
  expect(recovered.out).toContain("review threads readable again: 1 unresolved review thread(s)");
  expect(recovered.out).not.toContain("new review comment");
  expect(recovered.code).toBe(3);
  const real = await pr([{ checks: [passed], comments: [old] }, { checks: [passed], limited: true }, { checks: [passed], comments: [old, old.replace("r1", "r2")] }], watch);
  expect(real.out).toContain("1 new review comment(s)");
  expect(real.code).toBe(2);
}, 30_000);

test("pr-state reads a repository name with a dot, and explains a missing gh and a bad --repo", async () => {
  const repo = resolve(temp, "checkout");
  mkdirSync(repo);
  for (const args of [["init", "-q"], ["remote", "add", "origin", "https://github.com/acme/next.js.git"]]) Bun.spawnSync(["git", ...args], { cwd: repo });
  const rest = parsed(await pr({ checks: [failed, passed] }, ["7", "--json"], { PR_STATE_FORCE_REST: "1" }, repo));
  expect(rest).toMatchObject({ owner: "acme", name: "next.js", checks: { total: 1, failed: [] } });
  const missing = await pr({}, ["7"], { PATH: resolve(process.execPath, "..") + ":" + resolve(Bun.which("node")!, "..") });
  if (!Bun.which("gh", { PATH: resolve(Bun.which("node")!, "..") })) expect(missing.err).toContain("GitHub CLI (gh) is not on PATH");
  expect(missing.code).toBe(1);
  for (const args of [["7", "--repo"], ["7", "--repo", "next.js"], ["7", "8"]]) expect((await pr({}, args)).code).toBe(1);
});

test("pr-state leaves another watcher alone and says which file holds the lock", async () => {
  const locks = resolve(temp, "state", "held", "astack"), lock = resolve(locks, "pr-acme-next.js-7.lock");
  mkdirSync(locks, { recursive: true });
  // Process 1 always runs and is not ours, so signalling it is refused rather than reported as gone.
  for (const pid of [1, process.pid]) {
    writeFileSync(lock, String(pid));
    const r = await pr({ checks: [passed] }, ["7", "--watch"], { XDG_STATE_HOME: resolve(temp, "state", "held") });
    expect(r.code).toBe(1);
    expect(r.err).toContain(`another watcher (pid ${pid}) already holds`);
    expect(r.err).toContain(lock);
  }
});
