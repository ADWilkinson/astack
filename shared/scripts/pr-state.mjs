#!/usr/bin/env node
// What stands between a PR and merge: the head commit, every check on that
// exact head (plus required checks that have not started), unresolved review
// threads with replies, review decision and mergeability. One read by default;
// --watch keeps reading until the PR is ready or needs action.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const SETTLE = 180_000;
const HELP = `pr-state: what stands between this PR and merge

Usage:
  node pr-state.mjs [PR number or URL] [--repo OWNER/NAME] [--json]
  node pr-state.mjs [PR] --watch [--interval SECONDS] [--timeout SECONDS]

Without a PR argument, uses the PR for the current branch. When a check ran more
than once on the head, the newest run counts. A head with no checks at all is
pending for ${SETTLE / 60000} minutes after the PR last changed, then ready: CI may not have
started yet, or the repository may have none.

One-shot exit code: 0 ready, 2 blocked or pending, 1 error.

--watch polls (default every 30s, for up to 3600s) and prints one line per
change: checks finishing, new review comments, head or base moving (with the
files the PR and the new base commits both touch), merge state changes. It is
silent while nothing changes. It exits:
  0  ready on two consecutive identical reads, or merged
  2  action needed: a check failed, changes requested, new unresolved
     comments, conflict, branch behind, or the PR was closed
  3  timed out while still pending
  1  error, or another watcher already holds this PR
Run it as a background task and act when it exits; do not post progress
comments while it runs.
`;

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) { process.stdout.write(HELP); process.exit(0); }
const flag = name => args.includes(name);
const opt = (name, fallback) => { const i = args.indexOf(name); if (i < 0) return fallback;
  const v = Number(args[i + 1]); if (!Number.isFinite(v) || v <= 0) die(`${name} needs a positive number`); return v; };
function die(msg) { process.stderr.write(`pr-state: ${msg}\n`); process.exit(1); }
const json = flag("--json"), watch = flag("--watch");
const interval = opt("--interval", 30), timeout = opt("--timeout", 3600);
const valued = new Set(["--repo", "--interval", "--timeout"]);
const [target, ...extra] = args.filter((a, i) => !a.startsWith("--") && !valued.has(args[i - 1]));
const repoArg = args.includes("--repo") ? args[args.indexOf("--repo") + 1] ?? "" : undefined;
for (const a of args) if (a.startsWith("--") && !["--json", "--watch", "--help", ...valued].includes(a)) die(`unknown option ${a}`);
if (extra.length) die(`one PR at a time: ${target} and ${extra[0]}`);
if (repoArg !== undefined && !/^[^/\s-][^/\s]*\/[^/\s]+$/.test(repoArg)) die("--repo needs OWNER/NAME");

function gh(argv) {
  try { return execFileSync("gh", argv, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 }); }
  catch (e) {
    if (e.code === "ENOENT") throw new Error("the GitHub CLI (gh) is not on PATH; install it and run gh auth login");
    throw new Error((e.stderr || e.message).toString().trim());
  }
}

const query = `query($owner:String!,$name:String!,$number:Int!,$after:String){
  repository(owner:$owner,name:$name){ pullRequest(number:$number){
    commits(last:1){ nodes{ commit{ oid statusCheckRollup{ contexts(first:100){ pageInfo{ hasNextPage } nodes{
      __typename
      ... on CheckRun{ name status conclusion startedAt detailsUrl isRequired(pullRequestNumber:$number)
        checkSuite{ workflowRun{ databaseId event workflow{ name } } } }
      ... on StatusContext{ context state createdAt targetUrl isRequired(pullRequestNumber:$number) }
    } } } } } }
    reviewThreads(first:100, after:$after){ pageInfo{ hasNextPage endCursor } nodes{
      id isResolved isOutdated path line originalLine
      comments(first:30){ totalCount nodes{ author{ login } body url createdAt } }
    } }
  } } }`;

const passing = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);
const pendingStates = new Set(["QUEUED", "IN_PROGRESS", "PENDING", "WAITING", "REQUESTED", "EXPECTED"]);
const rank = c => passing.has(c.state) ? 0 : pendingStates.has(c.state) ? 1 : 2;
let requiredContexts = null;   // from branch protection, read once; null when not readable

// A re-run reports beside the run it replaces, and a cancelled run beside the one that superseded it. Keep the
// newest of each name, workflow and event, as GitHub does. One that is queued has no start time yet: it is newest.
const checkKey = c => [c.workflow, c.name, c.event].join("\n");
function latest(checks) {
  const at = c => c.startedAt ? Date.parse(c.startedAt) : pendingStates.has(c.state) ? Infinity : 0;
  const kept = new Map();
  for (const c of checks) { const held = kept.get(checkKey(c)); if (!held || at(c) >= at(held)) kept.set(checkKey(c), c); }
  const all = [...kept.values()];
  // Two workflows can each have a "build"; say which one only then.
  for (const c of all) c.label = c.workflow && all.some(x => x !== c && x.name === c.name) ? `${c.workflow} / ${c.name} (${c.event})` : c.name;
  return { total: all.length, failed: all.filter(c => rank(c) === 2), pending: all.filter(c => rank(c) === 1), all };
}

// GraphQL (and so `gh pr view`) has its own rate limit; REST usually still has room.
const rateLimited = e => /rate limit|RATE_LIMITED|secondary rate/i.test(e.message);
function restTarget() {
  let owner, name, number;
  const url = /github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/.exec(target ?? "");
  if (url) [, owner, name, number] = url;
  else {
    if (repoArg) [owner, name] = repoArg.split("/");
    else {
      const remote = execFileSync("git", ["remote", "get-url", "origin"], { encoding: "utf8" }).trim();
      [, owner, name] = /github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(remote) ?? [];
    }
    if (target && /^\d+$/.test(target)) number = target;
    else {
      const branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" }).trim();
      number = JSON.parse(gh(["api", `repos/${owner}/${name}/pulls?head=${owner}:${branch}&state=all`]))[0]?.number;
    }
  }
  if (!owner || !name || !number) throw new Error("could not resolve the PR for the REST fallback; pass its URL");
  return { owner, name, number };
}
function readRest() {
  const { owner, name, number } = restTarget();
  const p = JSON.parse(gh(["api", `repos/${owner}/${name}/pulls/${number}`]));
  const runs = JSON.parse(gh(["api", `repos/${owner}/${name}/commits/${p.head.sha}/check-runs?per_page=100`])).check_runs ?? [];
  const statuses = JSON.parse(gh(["api", `repos/${owner}/${name}/commits/${p.head.sha}/status`])).statuses ?? [];
  let workflows = new Map();
  try { workflows = new Map(JSON.parse(gh(["api", `repos/${owner}/${name}/actions/runs?head_sha=${p.head.sha}&per_page=100`])).workflow_runs.map(w => [String(w.id), w])); }
  catch { /* no Actions, or no permission to read it: checks are told apart by name alone */ }
  const checks = latest([
    ...runs.map(r => {
      const runId = /\/runs\/(\d+)/.exec(r.details_url ?? "")?.[1] ?? null, from = workflows.get(runId);
      return { name: r.name, workflow: from?.name ?? null, event: from?.event ?? null, startedAt: r.started_at,
        state: (r.status === "completed" ? r.conclusion ?? "unknown" : r.status).toUpperCase(), required: null, url: r.html_url, runId };
    }),
    ...statuses.map(x => ({ name: x.context, workflow: null, event: null, startedAt: x.created_at, state: x.state.toUpperCase(), required: null, url: x.target_url, runId: null })),
  ]);
  const { failed, pending } = checks;
  const state = p.merged ? "MERGED" : p.state.toUpperCase();
  const mergeState = (p.mergeable_state ?? "unknown").toUpperCase();
  const blockers = ["GraphQL rate limit reached: review threads and review decision not read (REST fallback)"];
  if (state !== "OPEN") blockers.push(`PR is ${state}`);
  if (p.draft) blockers.push("PR is a draft");
  if (failed.length) blockers.push(`${failed.length} failing check(s)`);
  if (pending.length) blockers.push(`${pending.length} pending check(s)`);
  if (mergeState === "DIRTY") blockers.push("merge conflict with base");
  if (mergeState === "BEHIND") blockers.push("branch is behind base; update it");
  if (mergeState === "BLOCKED") blockers.push("branch protection blocks merge (required review or check)");
  return { pr: p.html_url, owner, name, number: p.number, state, head: p.head.sha, base: p.base.sha,
    branch: `${p.head.ref} -> ${p.base.ref}`, reviewDecision: "UNKNOWN", mergeable: p.mergeable === null ? "UNKNOWN" : p.mergeable ? "MERGEABLE" : "CONFLICTING",
    mergeState, isDraft: p.draft, checks, unresolvedThreads: [], blockers, ready: false, degraded: true };
}

function read() {
  if (process.env.PR_STATE_FORCE_REST) return readRest();
  try { return readGraphql(); }
  catch (e) { if (rateLimited(e)) return readRest(); throw e; }
}

function readGraphql() {
  const viewArgs = ["pr", "view", ...(target ? [target] : []), "--json",
    "number,url,headRefOid,headRefName,baseRefName,baseRefOid,isDraft,state,mergeable,mergeStateStatus,reviewDecision,updatedAt"];
  if (repoArg) viewArgs.push("--repo", repoArg);
  const pr = JSON.parse(gh(viewArgs));
  const [, owner, name] = /github\.com\/([^/]+)\/([^/]+)\/pull\//.exec(pr.url) ?? [];

  let threads = [], after = null, commit;
  do {
    const data = JSON.parse(gh(["api", "graphql", "-f", `query=${query}`, "-f", `owner=${owner}`, "-f", `name=${name}`,
      "-F", `number=${pr.number}`, ...(after ? ["-f", `after=${after}`] : [])])).data.repository.pullRequest;
    commit ??= data.commits.nodes[0]?.commit;
    threads.push(...data.reviewThreads.nodes);
    after = data.reviewThreads.pageInfo.hasNextPage ? data.reviewThreads.pageInfo.endCursor : null;
  } while (after);

  if (requiredContexts === null) {
    try { requiredContexts = JSON.parse(gh(["api", `repos/${owner}/${name}/branches/${encodeURIComponent(pr.baseRefName)}/protection/required_status_checks`])).contexts ?? []; }
    catch { requiredContexts = []; /* no protection, or no permission to read it */ }
  }

  const reported = (commit?.statusCheckRollup?.contexts.nodes ?? []).map(c => {
    if (c.__typename !== "CheckRun") return { name: c.context, workflow: null, event: null, startedAt: c.createdAt, state: c.state, required: c.isRequired, url: c.targetUrl, runId: null };
    const from = c.checkSuite?.workflowRun;
    return { name: c.name, workflow: from?.workflow?.name ?? null, event: from?.event ?? null, startedAt: c.startedAt,
      state: c.status === "COMPLETED" ? (c.conclusion ?? "UNKNOWN") : c.status, required: c.isRequired, url: c.detailsUrl, runId: from?.databaseId ?? null };
  });
  // A required check that has not started yet does not appear in the rollup at all.
  for (const ctx of requiredContexts) if (!reported.some(c => c.name === ctx)) reported.push({ name: ctx, workflow: null, event: null, startedAt: null, state: "EXPECTED", required: true, url: null, runId: null });
  const checks = latest(reported), { failed, pending } = checks;
  const open = threads.filter(t => !t.isResolved).map(t => ({
    path: t.path, line: t.line ?? t.originalLine, outdated: t.isOutdated, id: t.id,
    comments: t.comments.nodes.map(c => ({ author: c.author?.login ?? "ghost", body: c.body.trim(), url: c.url, at: c.createdAt })),
    moreReplies: Math.max(0, t.comments.totalCount - t.comments.nodes.length),
  }));

  const blockers = [];
  if (pr.state !== "OPEN") blockers.push(`PR is ${pr.state}`);
  if (pr.isDraft) blockers.push("PR is a draft");
  if (commit && commit.oid !== pr.headRefOid) blockers.push("check rollup is not for the current head; re-read");
  if (failed.length) blockers.push(`${failed.length} failing check(s)`);
  if (pending.length) blockers.push(`${pending.length} pending check(s)`);
  if (!checks.total && pr.state === "OPEN" && Date.now() - Date.parse(pr.updatedAt) < SETTLE) blockers.push("no check has reported on this head yet; re-read in a few minutes");
  if (open.length) blockers.push(`${open.length} unresolved review thread(s)`);
  if (commit?.statusCheckRollup?.contexts.pageInfo.hasNextPage) blockers.push("more than 100 checks; only the first 100 were read (gh pr checks for the rest)");
  if (pr.reviewDecision === "CHANGES_REQUESTED") blockers.push("changes requested");
  if (pr.reviewDecision === "REVIEW_REQUIRED") blockers.push("approving review required");
  if (pr.mergeable === "CONFLICTING") blockers.push("merge conflict with base");
  if (pr.mergeable === "UNKNOWN") blockers.push("mergeability not computed yet; re-read in a minute");
  const mergeStates = { BLOCKED: "branch protection blocks merge (required review or check)", BEHIND: "branch is behind base; update it",
    DIRTY: "merge conflict with base", UNSTABLE: "a non-passing check affects merge" };
  if (pr.state === "OPEN" && mergeStates[pr.mergeStateStatus] && !blockers.includes(mergeStates[pr.mergeStateStatus]))
    blockers.push(mergeStates[pr.mergeStateStatus]);

  return { pr: pr.url, owner, name, number: pr.number, state: pr.state, head: pr.headRefOid, base: pr.baseRefOid,
    branch: `${pr.headRefName} -> ${pr.baseRefName}`, reviewDecision: pr.reviewDecision || "NONE",
    mergeable: pr.mergeable, mergeState: pr.mergeStateStatus, isDraft: pr.isDraft,
    checks, unresolvedThreads: open, blockers, ready: blockers.length === 0 };
}

function render(r) {
  const out = [r.pr, `head ${r.head.slice(0, 12)}  ${r.branch}  review: ${r.reviewDecision}  merge: ${r.mergeState}`,
    r.checks.total ? `checks: ${r.checks.total - r.checks.failed.length - r.checks.pending.length}/${r.checks.total} passing` : "checks: none reported"];
  for (const c of r.checks.failed) out.push(`  FAIL ${c.required ? "(required) " : ""}${c.label}  ${c.runId ? `gh run view ${c.runId} --log-failed` : c.url ?? ""}`);
  for (const c of r.checks.pending) out.push(`  wait ${c.required ? "(required) " : ""}${c.label}${c.state === "EXPECTED" ? " (not started)" : ""}`);
  if (r.unresolvedThreads.length) out.push(`unresolved threads: ${r.unresolvedThreads.length}`);
  for (const t of r.unresolvedThreads) {
    out.push(`  ${t.path}:${t.line ?? "?"}${t.outdated ? " (outdated - check if still true)" : ""}`);
    for (const c of t.comments) out.push(`    @${c.author}: ${c.body.split("\n")[0].slice(0, 160)}`);
    if (t.moreReplies) out.push(`    (+${t.moreReplies} more replies: open the thread)`);
    out.push(`    ${t.comments[0]?.url ?? ""}`);
  }
  out.push(r.ready ? `READY: no blockers on this head${r.checks.total ? "" : "; no checks ran"}` : `BLOCKED: ${r.blockers.join("; ")}`);
  return out.join("\n") + "\n";
}

if (!watch) {
  let r;
  try { r = read(); } catch (e) { die(e.message); }
  process.stdout.write(json ? JSON.stringify(r, null, 2) + "\n" : render(r));
  process.exit(r.ready ? 0 : 2);
}

// ---- watch mode ----
const sleep = ms => new Promise(res => setTimeout(res, ms));
const stamp = () => new Date().toISOString().slice(11, 19);
const emit = (kind, text, data = {}) => process.stdout.write(json
  ? JSON.stringify({ at: new Date().toISOString(), kind, text, ...data }) + "\n" : `${stamp()} ${kind.padEnd(8)} ${text}\n`);

let first;
for (let attempt = 0; ; attempt++) {
  try { first = read(); break; }
  catch (e) { if (attempt >= 3) die(e.message); await sleep(2000 * 2 ** attempt); }
}

// One watcher per PR, so two agents do not race on the same thread or merge.
const stateDir = join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "astack");
const lock = join(stateDir, `pr-${first.owner}-${first.name}-${first.number}.lock`);
// EPERM: it exists and belongs to someone else.
const running = pid => { try { return process.kill(pid, 0); } catch (e) { return e.code === "EPERM"; } };
mkdirSync(stateDir, { recursive: true });
try {
  const holder = Number(readFileSync(lock, "utf8"));
  if (holder && holder !== process.pid && running(holder)) die(`another watcher (pid ${holder}) already holds ${first.pr}. If that process is something else, delete ${lock}`);
} catch (e) { if (e.code !== "ENOENT") throw e; }
writeFileSync(lock, String(process.pid));
const release = () => rmSync(lock, { force: true });
process.on("exit", release);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => process.exit(130));

// Every comment seen so far. The REST fallback cannot read them, so until GraphQL has answered once there is
// nothing to compare with, and a comment it returns may be weeks old.
let seen = null;
const comments = r => r.unresolvedThreads.flatMap(t => t.comments.map(c => ({ ...c, path: t.path, line: t.line })));
function freshComments(r) {
  if (r.degraded) return [];
  const fresh = seen ? comments(r).filter(c => !seen.has(c.url)) : [];
  seen = new Set([...seen ?? [], ...comments(r).map(c => c.url)]);
  return fresh;
}
freshComments(first);
emit("watching", `${first.pr} head ${first.head.slice(0, 7)}: ${first.ready ? "ready, confirming" : first.blockers.join("; ")}`);

const actionNeeded = r => {
  const why = [];
  if (r.state === "CLOSED") why.push("PR was closed");
  if (r.checks.failed.length) why.push(`failing: ${r.checks.failed.map(c => c.label).join(", ")}`);
  if (r.reviewDecision === "CHANGES_REQUESTED") why.push("changes requested");
  if (r.mergeable === "CONFLICTING" || r.mergeState === "DIRTY") why.push("merge conflict");
  if (r.mergeState === "BEHIND") why.push("branch is behind base");
  return why;
};

let prev = first, readyStreak = first.ready ? 1 : 0, errors = 0;
const startWhy = actionNeeded(first);
if (first.state === "MERGED") { emit("merged", first.pr); process.exit(0); }
if (startWhy.length) { emit("action", startWhy.join("; ")); process.stdout.write(json ? "" : render(first)); process.exit(2); }
const deadline = Date.now() + timeout * 1000;

while (Date.now() < deadline) {
  await sleep(interval * 1000);
  let r;
  try { r = read(); errors = 0; }
  catch (e) {
    if (++errors >= 10) die(`giving up after 10 failed reads: ${e.message}`);
    emit("retry", `read failed (${errors}/10): ${e.message.split("\n")[0]}`);
    await sleep(Math.min(120000, 5000 * 2 ** errors));
    continue;
  }
  if (r.head !== prev.head) { emit("head", `${prev.head.slice(0, 7)} -> ${r.head.slice(0, 7)}; earlier check results no longer count`); readyStreak = 0; }
  if (r.base && prev.base && r.base !== prev.base) {
    let overlap = [];
    try {
      const changed = JSON.parse(gh(["api", `repos/${r.owner}/${r.name}/compare/${prev.base}...${r.base}`, "--jq", "[.files[].filename]"]));
      const mine = JSON.parse(gh(["pr", "view", String(r.number), "--repo", `${r.owner}/${r.name}`, "--json", "files", "--jq", "[.files[].path]"]));
      overlap = mine.filter(f => changed.includes(f));
    } catch { /* comparison unavailable; still report the move */ }
    emit("base", `base moved ${prev.base.slice(0, 7)} -> ${r.base.slice(0, 7)}${overlap.length ? `; also touched by the PR: ${overlap.join(", ")}` : ""}`);
  }
  const before = new Map(prev.checks.all.map(c => [checkKey(c), c.state]));
  for (const c of r.checks.all) {
    const was = before.get(checkKey(c));
    if (was !== c.state && !pendingStates.has(c.state)) emit(passing.has(c.state) ? "pass" : "fail", `${c.label}${c.runId && !passing.has(c.state) ? `  gh run view ${c.runId} --log-failed` : ""}`);
  }
  const fresh = freshComments(r);
  for (const c of fresh) emit("comment", `@${c.author} on ${c.path}:${c.line ?? "?"}: ${c.body.split("\n")[0].slice(0, 140)}  ${c.url}`);
  if (r.mergeState !== prev.mergeState) emit("merge", `${prev.mergeState} -> ${r.mergeState}`);
  if (r.degraded !== prev.degraded) emit("read", r.degraded ? r.blockers[0] : `review threads readable again: ${r.ready ? "no blockers" : r.blockers.join("; ")}`);
  else if (r.reviewDecision !== prev.reviewDecision) emit("review", `${prev.reviewDecision} -> ${r.reviewDecision}`);

  if (r.state === "MERGED") { emit("merged", r.pr); process.exit(0); }
  const why = actionNeeded(r);
  if (fresh.length) why.push(`${fresh.length} new review comment(s)`);
  if (why.length) { emit("action", why.join("; ")); if (!json) process.stdout.write(render(r)); process.exit(2); }

  // Green only counts when two consecutive reads agree on the same head.
  readyStreak = r.ready && (r.head === prev.head) ? readyStreak + 1 : r.ready ? 1 : 0;
  if (readyStreak >= 2) { emit("ready", `${r.pr} head ${r.head.slice(0, 7)}: no blockers on two consecutive reads`); process.exit(0); }
  prev = r;
}
emit("timeout", `still blocked after ${timeout}s: ${prev.blockers.join("; ")}`);
process.exit(3);
