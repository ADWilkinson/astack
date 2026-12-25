// Checks an agent treats as proof: each case here once passed, failed or hung when it should not have.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, resolve } from "node:path";
import { pathToFileURL } from "node:url";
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
  const bad = await node([live, "not-a-url", "--poll", "30"]);
  expect(bad.code).toBe(1);
  expect(Date.now() - started).toBeLessThan(20_000);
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
  for (const args of [["init", "-q"], ["remote", "add", "origin", "https://github.com/acme/next.js.git"]]) Bun.spawnSync(["git", ...args], { cwd: repo, env: process.env });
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

const slop = script("deslop", "slop-scan.mjs");
const fixture = (name: string, body: string) => { const file = resolve(temp, name); mkdirSync(resolve(file, ".."), { recursive: true }); writeFileSync(file, body); return file; };
const lines = (text: string) => JSON.parse(text).files.flatMap((f: any) => f.hits.map((h: any) => `${h.rule}:${h.line}`));

test("slop-scan finishes quickly on one enormous token or line", async () => {
  fixture("line.py", `${"except ".repeat(74_000)}\n`);
  fixture("token.md", `Logo: data:image/png;base64,${"iVBORw0KGgo".repeat(36_000)}\n\nIdea -> build -> ship.\n`);
  const started = Date.now(), r = await node([slop, "token.md", "line.py", "--json"]);
  expect([lines(r.out), JSON.parse(r.out).scannedFiles]).toEqual([["arrow-chain:3"], 2]);
  expect(Date.now() - started).toBeLessThan(8000);
}, 30_000);

test("slop-scan never passes a gate that scanned nothing", async () => {
  fixture("note.markdown", "Delve into our seamless platform. I hope this helps!\n");
  fixture("data.json", "{}\n"); fixture("big.md", "word ".repeat(120_000)); fixture("clean/a.md", "The fee is 2 pence.\n"); fixture("bare/data.json", "{}\n");
  fixture("kept.md", "<!-- slop-scan: ignore-file -->\nDelve into our seamless platform.\n");
  for (const [args, code, text] of [
    [["note.markdown", "--fail-on", "high"], 2, ""],
    [["note.markdown", "--fail-on"], 1, "--fail-on needs a value"],
    [["note.markdown", "--fail-on", ""], 1, "--fail-on needs a value"],
    [["data.json", "--fail-on", "high"], 1, "data.json: not a type it reads"],
    [["big.md", "--fail-on", "high"], 1, "big.md: over 512 KB"],
    [["bare", "--fail-on", "high"], 1, "nothing to scan"],
    // A list of changed files holds types it does not read. It says so and checks the rest.
    [["data.json", "clean/a.md", "--fail-on", "high"], 0, "data.json: not a type it reads"],
    [["kept.md", "--fail-on", "high"], 0, ""],
  ] as const) {
    const r = await node([slop, ...args]);
    expect({ args, code: r.code }).toEqual({ args, code });
    expect(r.err).toContain(text);
  }
});

test("slop-scan reports the line the phrase is on, and leaves a copyright line and a zoom cap above 1 alone", async () => {
  fixture("lines.md", ["# Notes", "", "The fee is fixed.", "", "That's it.", "", "\u26a1\ufe0f Fast sync", "", "- **Rates:** shown first", "", "\u00a9 2026 Acme Ltd"].join("\n"));
  expect(lines((await node([slop, "lines.md", "--json"])).out)).toEqual(["staged-reveal:5", "emoji-bullet:7", "bold-lead-list:9"]);
  fixture("ignored.md", "The fee is fixed.\n\nThat's it. <!-- slop-scan: ignore-line -->\n");
  expect((await node([slop, "ignored.md", "--fail-on", "medium"])).code).toBe(0);
  for (const [content, hits] of [["maximum-scale=1.5", []], ["maximum-scale=1.0", ["zoom-disabled:1"]], ["user-scalable=no", ["zoom-disabled:1"]]] as const) {
    fixture("zoom.html", `<meta name="viewport" content="width=device-width, ${content}">`);
    expect(lines((await node([slop, "zoom.html", "--json"])).out)).toEqual([...hits]);
  }
});

test("slop-scan flags every form of an except that only passes, and skips dot folders and installed packages", async () => {
  fixture("swallow/a.py", ["except Exception as e:\n    pass", "except (KeyError, ValueError):\n    pass", "except json.JSONDecodeError:\n    pass", "except KeyError:\n    pass", "except:\n    pass",
    "except KeyError: pass", "except Exception as e:\n    log(e)", "except KeyError:\n    passed = True", "except KeyError:\n    # nothing to do except the first two:\n    pass_on()"].map(handler => `try:\n    load()\n${handler}\n`).join(""));
  for (const dir of [".next", ".git", ".turbo", "node_modules"]) fixture(`swallow/${dir}/a.py`, "try:\n    load()\nexcept:\n    pass\n");
  const r = await node([slop, "swallow", "--json"]);
  expect(lines(r.out)).toEqual([3, 7, 11, 15, 19, 23].map(line => `swallowed-error:${line}`));
  expect(JSON.parse(r.out).scannedFiles).toBe(1);
});

test("slop-scan piped into a command that stops reading prints no crash and keeps its exit code", () => {
  const page = fixture("piped.md", "Unlock seamless growth.\n");
  for (const [args, code] of [["", 0], ["--json", 0], ["--fail-on high", 0], ["--fail-on medium", 2]] as const) {
    const r = Bun.spawnSync(["bash", "-c", `node "${script("deslop", "slop-scan.mjs")}" "${page}" ${args} | true; exit \${PIPESTATUS[0]}`], { env: process.env });
    expect([args, r.exitCode, r.stderr.toString()]).toEqual([args, code, ""]);
  }
  // A reader that does not stop gets everything, past what a pipe holds at once.
  const long = fixture("long.md", "Unlock seamless growth.\n\n".repeat(3000));
  const all = Bun.spawnSync(["bash", "-c", `node "${script("deslop", "slop-scan.mjs")}" "${long}" --json --fail-on medium | (sleep 0.3; cat); exit \${PIPESTATUS[0]}`], { env: process.env });
  expect([all.exitCode, JSON.parse(all.stdout.toString()).scannedFiles]).toEqual([2, 1]);
});

test("slop-scan counts a linked file once and survives links that loop", async () => {
  fixture("links/real/a.md", "Delve into it.\n");
  symlinkSync("real", resolve(temp, "links/copy")); symlinkSync("..", resolve(temp, "links/real/up")); symlinkSync("links/real/a.md", resolve(temp, "alias.md"));
  const r = await node([slop, "links", "alias.md", "--json"]);
  expect(r.code).toBe(0);
  expect(JSON.parse(r.out)).toMatchObject({ scannedFiles: 1, counts: { medium: 1 } });
});

test("fix-history sees a test outside --path and a name git would quote, and skips documentation fixes and routine updates", async () => {
  const repo = resolve(temp, "fixes");
  mkdirSync(repo);
  const git = (...args: string[]) => { const r = Bun.spawnSync(["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", ...args], { cwd: repo, env: process.env }); if (r.exitCode) throw new Error(r.stderr.toString()); };
  git("init", "-q");
  const commit = (subject: string, ...files: string[]) => { for (const file of files) fixture(`fixes/${file}`, subject); git("add", "-A"); git("commit", "-q", "-m", subject); };
  commit("fix: round the total", "src/total.ts", "tests/total.test.ts");
  commit("fix: close the caf\u00e9 early", "src/hours.ts", "tests/caf\u00e9.test.ts");
  commit("docs: fix broken sidebar links", "src/sidebar.ts");
  commit("docs(site): fix a crash note", "src/notes.ts");
  commit("fix(deps): update dependency left-pad to v2", "src/pad.ts");
  commit("fix(deps): bump the parser to stop a crash", "src/parse.ts", "tests/parse.test.ts");
  commit("fix(deps): pin the reader, 3.1 drops rows", "src/read.ts", "tests/read.test.ts");
  for (const args of [[], ["--path", "src"]]) {
    const r = parsed(await node([script("harden", "fix-history.mjs"), ...args, "--json"], {}, repo));
    expect(r).toMatchObject({ fixes: 4, fixesWithTests: 4, candidates: [] });
  }
  // The words that mark a chore also turn up in what a real fix was about.
  const real = ["Stop crash when the route prefix is empty", "Crash on unknown date format", "Orders: fixed a lost suffix", "Regression in changelog parser"];
  const chores = ["chore: fix lint", "Apply format fixes", "Correct a typo in the crash message", "Add a fixture for the crash", "Readme: broken badge"];
  for (const [i, subject] of [...real, ...chores].entries()) commit(subject, `src/extra-${i}.ts`);
  const { candidates } = parsed(await node([script("harden", "fix-history.mjs"), "--json"], {}, repo));
  expect(candidates.map((c: any) => c.subject).sort()).toEqual([...real].sort());
});

test("iso names the item it cannot draw instead of writing a broken drawing", async () => {
  const box = { box: [0, 0, 0, 1, 1, 1], fill: "$wall" }, scene = (items: unknown, extra = {}) => ({ palette: { wall: "#369" }, items, ...extra });
  for (const [bad, message] of [
    [scene([box, { box: [0, 0, 0, 1, 1] }]), "items[1]: box needs 6 numbers"],
    [scene([{ ...box, fill: "$wal", id: "shed" }]), 'items[0] (shed) fill: "$wal" is not in the palette (wall)'],
    [scene([{ ...box, fill: { top: "#fff", left: "#eee" } }]), "items[0] fill.right: needs a colour"],
    [scene([{ ...box, fill: "#12345" }]), '"#12345" is not a colour'],
    [scene([]), "items: needs at least one item"],
    [{ item: [box] }, "items: needs at least one item"],
    [scene([{ group: "house", items: [{ path: [[0, 0, 0]] }] }]), "items[0].items[0]: path needs two or more"],
    [scene([box], { unit: "20px" }), "unit: needs a number"],
  ] as const) {
    fixture("scene.json", JSON.stringify(bad));
    const r = await node([script("web-graphics", "iso.mjs"), "scene.json", "--out", "broken.svg"]);
    expect({ message, code: r.code }).toEqual({ message, code: 1 });
    expect(r.err).toContain(message);
  }
  expect(existsSync(resolve(temp, "broken.svg"))).toBe(false);
});

test("iso keeps alpha, escapes text and writes where --out says", async () => {
  fixture("good.json", JSON.stringify({ items: [{ box: [0, 0, 0, 1, 1, 1], fill: "#369c", id: 'a"b' }, { group: "labels", items: [{ label: [0, 0, 2], text: "Fees & <rates>" }] }] }));
  const r = await node([script("web-graphics", "iso.mjs"), "good.json", "--out", "good.svg"]);
  expect([r.code, r.out]).toEqual([0, ""]);
  const svg = readFileSync(resolve(temp, "good.svg"), "utf8");
  expect([...svg.matchAll(/<polygon[^>]* fill="(#[0-9a-f]+)"/g)].map(m => m[1]).every(fill => fill === "#369c" || /^#[0-9a-f]{6}cc$/.test(fill))).toBe(true);
  expect(svg).toContain('id="a&quot;b"');
  expect(svg).toContain("Fees &amp; &lt;rates>");
  expect(svg).not.toMatch(/NaN|Infinity|undefined/);
  for (const args of [["good.json", "--ouT", "x.svg"], ["good.json", "--out"], ["good.json", "scene.json"]]) expect((await node([script("web-graphics", "iso.mjs"), ...args])).code).toBe(1);
});

test("iso makes room for a long label, and leaves a drawing whose labels fit at its size", async () => {
  const { compile } = await import(script("web-graphics", "iso.mjs"));
  const box = { box: [0, 0, 0, 2, 2, 1], fill: "#336699" };
  const view = (...items: unknown[]) => /viewBox="([-\d. ]+)"/.exec(compile({ items: [box, ...items] }))![1].split(" ").map(Number);
  const [x, , w] = view();
  expect(view({ label: [1, 1, 1], text: "Shed" })).toEqual(view());
  const text = "Delivered to the front door", middle = view({ label: [1, 1, 1], text }), start = view({ label: [1, 1, 1], text, anchor: "start" }), end = view({ label: [1, 1, 1], text, anchor: "end" });
  // About half an em a letter is what a narrow face needs.
  for (const [, , width] of [middle, start, end]) expect(width).toBeGreaterThan(text.length * 6);
  expect([start[0], start[0] + start[2] > x + w]).toEqual([x, true]);
  expect(end[0]).toBeLessThan(x);
  expect(end[0] + end[2]).toBeCloseTo(x + w, 1);
});

test("a local file with a query or a fragment opens as that file, and a host is still a host", async () => {
  fixture("card.html", "<h1>Card</h1>"); fixture("odd#name.html", "<h1>Odd</h1>"); fixture("example.org/index.html", "<h1>A folder named like a site</h1>");
  const open = async (value: string) => {
    const r = await node(["--input-type=module", "-e", `import { pageUrl } from ${JSON.stringify(pathToFileURL(script("dogfood", "chrome.mjs")).href)}; console.log(pageUrl(process.argv[1]));`, value]);
    return (r.out || r.err).trim().replace(pathToFileURL(realpathSync(temp)).href, "TEMP");
  };
  const cases = { "card.html": "TEMP/card.html", "card.html?theme=dark": "TEMP/card.html?theme=dark", "card.html#dark": "TEMP/card.html#dark", "./card.html?a=1#b": "TEMP/card.html?a=1#b", "odd#name.html": "TEMP/odd%23name.html",
    "example.com?theme=dark": "http://example.com?theme=dark", "example.org#pricing": "http://example.org#pricing", "example.com/card.html?theme=dark": "http://example.com/card.html?theme=dark", "localhost:3000/#dark": "http://localhost:3000/#dark" };
  expect(Object.fromEntries(await Promise.all(Object.keys(cases).map(async value => [value, await open(value)])))).toEqual(cases);
});

// Each entry is a DESIGN.md typography block and the faces a page may use. An empty list means render-gate does not compare
// faces, and says so: half a list would fail a sound page, and a wrong one would pass any page.
test("render-gate reads the faces a design file names", async () => {
  const { readDesign } = await import(script("web-graphics", "design.mjs"));
  const read = (name: string, text: string) => readDesign(fixture(`designs/${name}`, text)).fonts;
  const blocks: [string, string[]][] = [
    ["body:\n  fontFamily: Inter   # not installed\n  fontWeight: 400\nh1: { fontFamily: Futura, fontSize: 48px }", ["Inter", "Futura"]],
    [`body:\n  fontFamily: "'Inter', sans-serif"\n  letterSpacing: "-0.02em"`, ["Inter"]],
    ["body:\n  fontFamily: >-\n    Inter, sans-serif\ncode:\n  fontFamilyMono: Menlo, monospace", ["Inter", "Menlo"]],
    ["body:\n  fontFamily:\n    - Inter\n    - sans-serif\ntext: Verdana", ["Inter", "Verdana"]],
    ["display: Futura 700\ntext: Verdana for body copy", ["Futura 700", "Futura", "Verdana for body copy", "Verdana"]],
    ["name: Futura\nfallback: Georgia, serif", ["Futura", "Georgia"]],
    ["display: Futura\n\n# the rest\n  body:   # text\n    - Verdana\n    - sans-serif", ["Futura", "Verdana"]],
    ["text: Verdana\nnumerals: tabular for prices and dates\nscale: 12 / 14 / 16\nweights: 400 and 700\navoid: Arial", ["Verdana"]],
    ['body:\n  fontFamily: Inter\n  usage: "Display / Hero"', ["Inter"]],
    ["display: Futura\ntext: var(--body), sans-serif", []],
    ["display: Futura\ntext: Inter and Inter Tight", []],
    ["headings: Title Case\nbody: Regular\nscale: [12, 14, 16]", []],
  ];
  for (const [block, faces] of blocks) for (const [ending, eol] of [["lf", "\n"], ["crlf", "\r\n"]]) {
    const text = ["---", "colors:", '  bg: "#ffffff"', "typography:", ...block.split("\n").map(line => /^(#|$)/.test(line) ? line : `  ${line}`), "---", ""].join(eol);
    expect({ block, ending, faces: read(`${ending}.md`, text) }).toEqual({ block, ending, faces });
  }
  expect(read("tokens.json", JSON.stringify({ bg: "#ffffff", fontFamily: ['"Inter"', "sans-serif"] }))).toEqual(["Inter"]);
  const css = (name: string, rules: string) => read(name, `:root{--bg:#fff;--font-size-lg:var(--step-2);--font-body:var(--face);/* --face: Verdana; */--face:Inter,sans-serif}\n${rules}\n`);
  expect(css("named.css", 'h1{font-family:var(--font-geist, "Geist")}')).toEqual(["Inter", "Geist"]);
  // This fallback is what shows when the brand face did not load, so it must not count as one.
  expect(css("fallback.css", "h1{font-family:var(--font-brand, Arial, sans-serif)}")).toEqual([]);
});

// Node refuses to start a .cmd file without a shell. Only Windows refuses, so this checks which program is chosen.
test("modern-web runs npm's own npx on Windows", async () => {
  const windows = `data:text/javascript,Object.defineProperty(process,"platform",{value:"win32"})`, npm = resolve(temp, "npm folder"), search = ["--import", windows, script("modern-web-guidance", "modern-web.mjs"), "search", 'a "dialog" & echo %PATH%'];
  fixture("npm folder/node_modules/npm/bin/npx-cli.js", "console.log(JSON.stringify({ args: process.argv.slice(2), telemetry: process.env.DISABLE_TELEMETRY })); process.exitCode = 7;");
  const r = await node(search, { PATH: `${npm}${delimiter}${process.env.PATH}`, DISABLE_TELEMETRY: "0" });
  expect([r.code, r.err]).toEqual([7, ""]);
  expect(parsed(r)).toEqual({ args: ["--yes", "--ignore-scripts", "--package=modern-web-guidance@1.0.5", "--", "modern-web-guidance", "search", 'a "dialog" & echo %PATH%'], telemetry: "1" });
});
