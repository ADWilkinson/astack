// The daily maintenance run. Scans sources.json, and only when something is new
// asks a model whether a skill should change. A change ships only after the
// deterministic gates below and an independent review pass. See docs/self-improvement.md.
//
//   ASTACK_WRITER_CMD='...' ASTACK_REVIEWER_CMD='...' bun scripts/self-improve.ts --state-dir <dir> [--dry-run]
//
// Each command runs in this checkout through `bash -c` with ASTACK_PROMPT_FILE set.
// Run it from a dedicated clean clone of main: a rejected change is discarded with git.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const PACKAGE = "astack-skills";
// The unattended run may change prose and version fields only. Scripts, the CLI,
// tests, workflows and the source list need a person, because they run on other machines.
const ALLOWED = [/^skills\/.+\.md$/, /^skills\/[^/]+\/agents\/openai\.yaml$/, /^shared\/references\/.+\.md$/, /^docs\/.+\.md$/,
  /^CHANGELOG\.md$/, /^catalog\.json$/, /^package\.json$/, /^plugin\.json$/, /^\.(claude|codex|cursor)-plugin\/[^/]+\.json$/];
const VERSION_ONLY = /^(package\.json|plugin\.json|\.(claude|codex|cursor)-plugin\/[^/]+\.json)$/;
const RISKY = [/\|\s*(ba|z)?sh\b/, /\b(curl|wget)\b/, /\bnpx\s+(-y|--yes)\b/, /\b(npm|pnpm|yarn|bun|pip|pipx|brew|cargo)\s+(i|install|add)\b/,
  /\bbase64\b/, /\beval\s*\(/, /\brm\s+-rf?\b/, /\bsudo\b/, /--admin\b/, /--no-verify\b/, /dangerously/i];

export const hosts = (text: string) => [...text.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map(match => match[1]!.toLowerCase().replace(/^www\./, ""));
export const nextVersions = (current: string) => { const [major, minor, patch] = current.split(".").map(Number) as [number, number, number]; return [`${major}.${minor}.${patch + 1}`, `${major}.${minor + 1}.0`]; };
const versionless = (text: string) => { const json = JSON.parse(text); delete json.version; return JSON.stringify(json); };

export type Change = { files: string[]; added: string[]; before: Record<string, string>; after: Record<string, string>; knownHosts: Set<string>; changelog: string };
// Everything a reviewer should never have to catch by reading.
export function gate(change: Change): { version?: string; problems: string[] } {
  const problems: string[] = [];
  for (const file of change.files) if (!ALLOWED.some(pattern => pattern.test(file))) problems.push(`${file}: outside what an unattended run may change`);
  for (const file of change.files.filter(file => VERSION_ONLY.test(file))) {
    try { if (versionless(change.before[file] ?? "{}") !== versionless(change.after[file] ?? "{}")) problems.push(`${file}: changed more than the version`); }
    catch { problems.push(`${file}: not valid JSON`); }
  }
  for (const line of change.added) {
    for (const host of hosts(line)) if (!change.knownHosts.has(host)) problems.push(`new link host ${host}: ${line.trim().slice(0, 120)}`);
    if (RISKY.some(pattern => pattern.test(line))) problems.push(`command or bypass wording needs a person: ${line.trim().slice(0, 120)}`);
  }
  let version: string | undefined;
  try {
    const before = JSON.parse(change.before["package.json"]!).version as string;
    version = JSON.parse(change.after["package.json"]!).version as string;
    if (!nextVersions(before).includes(version)) problems.push(`version ${before} -> ${version} is not the next patch or minor`);
    else if (!change.changelog.includes(`## ${version}\n`)) problems.push(`CHANGELOG.md has no entry for ${version}`);
  } catch { problems.push("package.json version unreadable"); }
  return { version, problems };
}

const sh = (cmd: string[], options: { env?: Record<string, string>; timeout?: number; allowFail?: boolean } = {}) => {
  const run = Bun.spawnSync(cmd, { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, ...options.env }, timeout: options.timeout });
  const out = run.stdout.toString(), err = run.stderr.toString();
  if (run.exitCode !== 0 && !options.allowFail) throw new Error(`${cmd.slice(0, 4).join(" ")} exited ${run.exitCode}: ${(err || out).trim().slice(-600)}`);
  return { code: run.exitCode, out, err };
};
const git = (...args: string[]) => sh(["git", ...args]).out;
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));
async function until<T>(what: string, minutes: number, probe: () => T | undefined): Promise<T> {
  for (const deadline = Date.now() + minutes * 60_000; Date.now() < deadline; await sleep(20_000)) { const value = probe(); if (value !== undefined) return value; }
  throw new Error(`timed out after ${minutes} min waiting for ${what}`);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const stateDir = resolve(args[args.indexOf("--state-dir") + 1] ?? "");
  if (!args.includes("--state-dir")) throw new Error("--state-dir is required");
  mkdirSync(resolve(stateDir, "rejected"), { recursive: true });
  const seen = resolve(stateDir, "seen.json"), digest = resolve(stateDir, "digest.md"), decision = resolve(stateDir, "decision.md"), verdict = resolve(stateDir, "verdict.md");
  // Sources that could not be read today. They are not marked seen, so they are offered again tomorrow.
  let unread: string[] = [];
  const today = new Date().toISOString().slice(0, 10);
  const finish = (outcome: string, detail: Record<string, unknown> = {}, advance = true) => {
    if (advance && !dryRun && existsSync(`${seen}.next`)) renameSync(`${seen}.next`, seen);
    const status = { at: new Date().toISOString(), outcome, dryRun, ...detail, ...(unread.length ? { unread } : {}) };
    writeFileSync(resolve(stateDir, "status.json"), `${JSON.stringify(status, null, 1)}\n`);
    console.log(JSON.stringify(status));
  };
  const discard = () => { git("reset", "--hard", "HEAD"); git("clean", "-fd", "--", "skills", "shared", "docs"); };
  const model = (role: string, template: string, command: string | undefined) => {
    if (!command) throw new Error(`ASTACK_${role}_CMD is not set`);
    const prompt = resolve(stateDir, `${role.toLowerCase()}-prompt.md`);
    writeFileSync(prompt, readFileSync(resolve(root, "scripts", template), "utf8").replaceAll("{{DIGEST}}", digest).replaceAll("{{DECISION}}", decision).replaceAll("{{VERDICT}}", verdict));
    // A half-finished edit left behind would stop every later run at the clean-checkout test.
    try { sh(["bash", "-c", command], { env: { ASTACK_PROMPT_FILE: prompt }, timeout: 60 * 60_000 }); } catch (error) { discard(); throw error; }
  };

  // Publishes the version at `sha` on main: package check, npm through the publish workflow, tag, GitHub release.
  // Failures here leave main ahead of npm; the next run starts by finishing the job.
  const release = async (version: string, sha: string, summary: string) => {
    const ci = await until("the package check", 30, () => {
      const run = JSON.parse(sh(["gh", "run", "list", "--workflow", "check.yml", "--commit", sha, "--limit", "1", "--json", "status,conclusion"], { allowFail: true }).out || "[]")[0];
      return run?.status === "completed" ? run.conclusion as string : undefined;
    });
    if (ci !== "success") throw new Error(`package check on ${sha} concluded ${ci}; ${version} is on main but not published`);
    sh(["gh", "workflow", "run", "publish.yml", "--ref", "main", "-f", "dry_run=false"]);
    await until(`${PACKAGE}@${version} on npm`, 30, () => sh(["npm", "view", `${PACKAGE}@${version}`, "version", "--prefer-online"], { allowFail: true }).out.trim() === version ? true : undefined);

    const work = mkdtempSync(resolve(tmpdir(), "astack-release-"));
    const archive = resolve(work, sh(["npm", "pack", `${PACKAGE}@${version}`, "--pack-destination", work, "--silent"]).out.trim().split("\n").pop()!);
    const notes = resolve(work, "notes.md");
    writeFileSync(notes, readFileSync(resolve(root, "CHANGELOG.md"), "utf8").split(/^## /m).find(section => section.startsWith(`${version}\n`))?.slice(version.length).trim() ?? summary);
    if (!git("tag", "--list", `v${version}`).trim()) git("tag", `v${version}`, sha);
    git("push", "--quiet", "origin", `v${version}`);
    if (sh(["gh", "release", "view", `v${version}`], { allowFail: true }).code !== 0) sh(["gh", "release", "create", `v${version}`, archive, "--title", `v${version}`, "--notes-file", notes, "--verify-tag"]);
    sh(["bun", "run", "history"]);
    if (git("status", "--porcelain").trim()) { git("commit", "--quiet", "-am", `chore: record ${version} release hashes`); git("push", "--quiet", "origin", "HEAD:main"); }
    rmSync(work, { recursive: true, force: true });
    if (process.env.ASTACK_AFTER_RELEASE_CMD) sh(["bash", "-c", process.env.ASTACK_AFTER_RELEASE_CMD], { env: { ASTACK_VERSION: version }, allowFail: true, timeout: 20 * 60_000 });
  };

  try {
    if (git("status", "--porcelain").trim()) throw new Error("checkout is not clean");
    git("fetch", "--quiet", "--tags", "origin", "main");
    if (git("rev-parse", "--abbrev-ref", "HEAD").trim() !== "main") throw new Error("not on main");
    git("merge", "--ff-only", "--quiet", "origin/main");
    if (git("rev-parse", "HEAD") !== git("rev-parse", "origin/main")) throw new Error("local main has commits origin does not");
    sh(["bun", "install", "--frozen-lockfile"], { allowFail: true });

    // A version on main that npm does not have is an unfinished release, from an earlier run or a person. Finish it first.
    const current = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).version as string;
    const registry = sh(["npm", "view", PACKAGE, "versions", "--json", "--prefer-online"]);
    if (!(JSON.parse(registry.out) as string[]).includes(current)) {
      const sha = git("rev-parse", "HEAD").trim();
      if (dryRun) { finish("would-finish-release", { version: current, sha }, false); process.exit(0); }
      await release(current, sha, `release ${current}`);
      finish("released", { version: current, sha, resumed: true }, false);
      process.exit(0);
    }

    const scan = JSON.parse(sh(["bun", "scripts/scout.ts", "--state", seen, "--digest", digest, "--window-days", String(Number(process.env.ASTACK_WINDOW_DAYS) || 7)]).out.trim().split("\n").pop()!);
    unread = [...scan.failed, ...scan.skipped];
    if (!scan.new) { finish("quiet"); process.exit(0); }

    for (const file of [decision, verdict]) rmSync(file, { force: true });
    model("WRITER", "improve-prompt.md", process.env.ASTACK_WRITER_CMD);
    // A change the reviewer fails gets one revision, which then faces every gate and a fresh review. A second failure is final.
    let reason = "", patch = "", version = "";
    const reject = (problems: string[]) => {
      writeFileSync(resolve(stateDir, "rejected", `${today}.patch`), patch);
      writeFileSync(resolve(stateDir, "rejected", `${today}.md`), `${problems.join("\n")}\n\n${reason}\n`);
      discard();
      finish("rejected", { new: scan.new, problems });
      process.exit(2);
    };
    let firstReview: string | undefined;
    for (;;) {
      git("reset", "--quiet");
      reason = existsSync(decision) ? readFileSync(decision, "utf8").trim() : "";
      const files = git("status", "--porcelain", "--untracked-files=all").split("\n").filter(Boolean).map(line => line.slice(3).replace(/^"|"$/g, "").split(" -> ").pop()!);
      if (!files.length) { finish("noop", { new: scan.new, reason: reason.split("\n")[0] ?? "", ...(firstReview ? { firstReview } : {}) }); process.exit(0); }

      git("add", "--intent-to-add", "--", ".");
      patch = git("diff", "HEAD");
      const tracked = git("ls-files", "-z", "--", "*.md", "sources.json").split("\0").filter(Boolean);
      const head = (file: string) => sh(["git", "show", `HEAD:${file}`], { allowFail: true }).out;
      const versioned = files.filter(file => VERSION_ONLY.test(file) || file === "package.json");
      const checked = gate({ files, added: patch.split("\n").filter(line => line.startsWith("+") && !line.startsWith("+++")).map(line => line.slice(1)),
        before: Object.fromEntries(versioned.map(file => [file, head(file)])), after: Object.fromEntries(versioned.map(file => [file, existsSync(resolve(root, file)) ? readFileSync(resolve(root, file), "utf8") : ""])),
        knownHosts: new Set(tracked.flatMap(file => hosts(head(file)))), changelog: readFileSync(resolve(root, "CHANGELOG.md"), "utf8") });
      if (!reason.startsWith("RELEASE:")) checked.problems.push("decision file does not start with RELEASE:");
      version = checked.version!;
      if (!checked.problems.length && sh(["npm", "view", `${PACKAGE}@${version}`, "version"], { allowFail: true }).out.trim() === version) checked.problems.push(`${version} is already on npm`);
      if (checked.problems.length) reject(checked.problems);
      const check = sh(["bun", "run", "check"], { allowFail: true, timeout: 20 * 60_000 });
      if (check.code !== 0) reject([`bun run check failed: ${(check.err || check.out).trim().slice(-800)}`]);
      rmSync(verdict, { force: true });
      model("REVIEWER", "review-prompt.md", process.env.ASTACK_REVIEWER_CMD);
      const ruling = existsSync(verdict) ? readFileSync(verdict, "utf8").trim() : "";
      if (git("diff", "HEAD") !== patch) reject(["the checkout changed during review"]);
      const outcome = ruling.split("\n")[0]?.trim();
      if (outcome === "PASS") break;
      // Only a written FAIL has findings to revise against.
      if (outcome !== "FAIL" || firstReview) reject([`review: ${ruling.slice(0, 1500) || "no verdict written"}`]);
      firstReview = ruling.slice(0, 1500);
      model("WRITER", "revise-prompt.md", process.env.ASTACK_WRITER_CMD);
    }

    const summary = reason.split("\n")[0]!.replace(/^RELEASE:\s*/, "").replace(/[^\x20-\x7e]/g, "").replace(/\.$/, "").slice(0, 70).trim() || "fold new source material into the skills";
    if (dryRun) {
      writeFileSync(resolve(stateDir, "dry-run.patch"), patch);
      discard();
      finish("would-release", { version, summary, new: scan.new, ...(firstReview ? { firstReview } : {}) });
      process.exit(0);
    }
    git("add", "-A");
    git("commit", "--quiet", "-m", `chore: ${summary.charAt(0).toLowerCase()}${summary.slice(1)}, release ${version}`);
    const sha = git("rev-parse", "HEAD").trim();
    git("push", "--quiet", "origin", "HEAD:main");

    await release(version, sha, summary);
    finish("released", { version, sha, summary, new: scan.new, ...(firstReview ? { firstReview } : {}) });
  } catch (error) {
    // The seen file stays put, so the same items are offered again on the next run.
    finish("failed", { error: (error as Error).message }, false);
    process.exit(1);
  }
}
