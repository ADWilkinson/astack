// The daily maintenance run. Scans sources.json, and only when something is new
// asks a model whether a skill should change. A change ships only after the
// deterministic gates below and an independent review pass. See docs/self-improvement.md.
//
//   ASTACK_WRITER_CMD='...' ASTACK_REVIEWER_CMD='...' bun scripts/self-improve.ts --state-dir <dir> [--dry-run]
//
// Each command runs in this checkout through `bash -c` with ASTACK_PROMPT_FILE set.
// Run it from a dedicated clean clone of main: a rejected change is discarded with git.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const PACKAGE = "astack-skills";
// The unattended run may change prose and version fields only. Scripts, the CLI,
// tests, workflows and the source list need a person, because they run on other machines.
const ALLOWED = [/^skills\/.+\.md$/, /^skills\/[^/]+\/agents\/openai\.yaml$/, /^shared\/references\/.+\.md$/, /^docs\/.+\.md$/,
  /^CHANGELOG\.md$/, /^catalog\.json$/, /^package\.json$/, /^plugin\.json$/, /^\.(claude|codex|cursor)-plugin\/[^/]+\.json$/];
const VERSION_ONLY = /^(package\.json|plugin\.json|\.(claude|codex|cursor)-plugin\/[^/]+\.json)$/;
// Ways to run code from outside this repository, then ways round a check. Names that are also plain words, such as go
// and plugin, count only where the rest of the line makes them a command. FLAGS is options, each with or without a value.
const FLAGS = String.raw`(-\S+\s+([^-\s]\S*\s+)?)*`;
const RISKY = [/\|\s*(env\s+)?(\/\S+\/)?((ba|z)?sh|iex|python3?)\b/, /(\b(ba|z)?sh|\bsource|(^|[\s`])\.)\s+<\(/, /\b(ba|z)?sh\s+-c\s+["']?(\$\(|`)/, /\b(curl|wget)\b/, /\b(npx|pnpx|bunx|uvx)\b/,
  /\b(pnpm|yarn)\s+dlx\b/, /\b(npm|bun)\s+(exec|x)\b/, /\b(npm|pnpm|yarn|bun)\s+create\b/, /\bnpm\s+init\s+(-[^\s`]+\s+)*[@\w]/, /\bpipx\s+run\b/, /\bdeno\s+run\b/, /\b(docker|podman)\s+run\b/,
  new RegExp(String.raw`\bgo\s+(install|get|run)\s+${FLAGS}(?!\.)\S+[/@]`),
  new RegExp(String.raw`\b(npm|pnpm|yarn|bun|pip3?|pipx|uv|brew|cargo|gem|apt|apt-get|dnf|yum|apk|conda|mamba)\s+${FLAGS}((tool|global)\s+)?(i|install|add)\b`),
  /(\/|\b(claude|codex|grok|gemini|gh)\s+)(plugins?|extensions?|ext|mcp)\s+(marketplace\s+)?(install|add)\b/,
  /\b(python3?|node|bun|deno|ruby|perl|osascript)\s+-(c|e)\b/, new RegExp(String.raw`\bgit\s+${FLAGS}clone\b`), /\bgh\s+repo\s+clone\b/, /\bclone\s+https?:/i, /\bbase64\b/, /\beval\s*\(/,
  /\brm\s+-rf?\b/, /\bsudo\b/, /--admin\b/, /--no-verify\b/, new RegExp(String.raw`\bgit\s+${FLAGS}push\b[^\`|;&]*\s(-[a-z]*f[a-z]*|--force|["']?\+\S+)(?![\w-])`), /dangerously/i];
// Release and reading credentials the model steps have no use for. The writer is the step that reads outside text.
const WITHHELD = ["AUTH_TOKEN", "CT0", "GH_TOKEN", "GITHUB_TOKEN", "NPM_TOKEN", "NODE_AUTH_TOKEN"];

// The host a browser would open: past any user@ part, without a trailing dot, and for //host links too.
export const hosts = (text: string) => [...text.matchAll(/(?:https?:)?\/\/[^\s<>"'`)\]]+/gi)].flatMap(match => {
  try { return [new URL(match[0].replace(/^\/\//, "https://")).hostname.replace(/\.$/, "").replace(/^www\./, "")]; } catch { return []; }
});
// Added lines as they stand in each hunk. A prefix test alone would skip a line that itself starts with "++".
export const addedLines = (patch: string) => patch.split(/^diff --git /m).slice(1)
  .flatMap(file => file.split(/^@@.*$/m).slice(1).join("\n").split("\n")).filter(line => line.startsWith("+")).map(line => line.slice(1));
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

const sh = (cmd: string[], options: { env?: Record<string, string | undefined>; timeout?: number; allowFail?: boolean } = {}) => {
  const run = Bun.spawnSync(cmd, { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, ...options.env }, timeout: options.timeout });
  const out = run.stdout.toString(), err = run.stderr.toString();
  if (run.exitCode !== 0 && !options.allowFail) throw new Error(`${cmd.slice(0, 4).join(" ")} exited ${run.exitCode}: ${(err || out).trim().slice(-600)}`);
  return { code: run.exitCode, out, err };
};
// No hooks: one left in .git would change the commit after the checks.
const git = (...args: string[]) => sh(["git", "-c", "core.hooksPath=/dev/null", ...args]).out;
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
  const discard = () => { git("reset", "--hard", "origin/main"); git("clean", "-fd"); };
  // Git runs commands named in its config, hooks and attributes, inside this process. A model step must leave them alone.
  const gitDir = resolve(root, git("rev-parse", "--git-common-dir").trim());
  const settings = () => Object.fromEntries(["config", "config.worktree", "info", "hooks"].flatMap(name => {
    const path = resolve(gitDir, name);
    if (!existsSync(path)) return [];
    return statSync(path).isDirectory() ? readdirSync(path, { recursive: true }).map(entry => resolve(path, String(entry))).filter(entry => statSync(entry).isFile()) : [path];
  }).sort().map(path => [path, readFileSync(path, "latin1")]));
  const restoreSettings = (before: Record<string, string>) => {
    const after = settings();
    if (JSON.stringify(after) === JSON.stringify(before)) return false;
    for (const path of Object.keys(after)) if (!(path in before)) rmSync(path);
    for (const [path, content] of Object.entries(before)) if (after[path] !== content) writeFileSync(path, content, "latin1");
    return true;
  };
  const model = (role: string, template: string, command: string | undefined) => {
    if (!command) throw new Error(`ASTACK_${role}_CMD is not set`);
    const prompt = resolve(stateDir, `${role.toLowerCase()}-prompt.md`);
    writeFileSync(prompt, readFileSync(resolve(root, "scripts", template), "utf8").replaceAll("{{DIGEST}}", digest).replaceAll("{{DECISION}}", decision).replaceAll("{{VERDICT}}", verdict));
    const before = settings();
    try { sh(["bash", "-c", command], { env: { ...Object.fromEntries(WITHHELD.map(name => [name, undefined])), ASTACK_PROMPT_FILE: prompt }, timeout: 60 * 60_000 }); }
    finally { if (restoreSettings(before)) throw new Error(`the ${role.toLowerCase()} changed git settings in .git; they were put back`); }
  };

  // Publishes the version at `sha` on main: package check, npm through the publish workflow, tag, GitHub release.
  // Failures here leave main ahead of npm; the next run starts by finishing the job.
  const release = async (version: string, sha: string, summary: string) => {
    const ci = await until("the package check", 30, () => {
      const run = JSON.parse(sh(["gh", "run", "list", "--workflow", "check.yml", "--commit", sha, "--limit", "1", "--json", "status,conclusion"], { allowFail: true }).out || "[]")[0];
      return run?.status === "completed" ? run.conclusion as string : undefined;
    });
    if (ci !== "success") throw new Error(`package check on ${sha} concluded ${ci}; ${version} is on main but not published`);
    const published = () => sh(["npm", "view", `${PACKAGE}@${version}`, "version", "--prefer-online"], { allowFail: true }).out.trim() === version ? true : undefined;
    // The workflow publishes the tip of main, so it is told which commit was checked and refuses any other.
    if (!published()) sh(["gh", "workflow", "run", "publish.yml", "--ref", "main", "-f", "dry_run=false", "-f", `expected_sha=${sha}`]);
    await until(`${PACKAGE}@${version} on npm`, 30, published);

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

  // Set once the clone is known to be clean and level with origin. From then on whatever is left in it is this run's.
  let level = false;
  try {
    if (git("status", "--porcelain").trim()) throw new Error("checkout is not clean");
    git("fetch", "--quiet", "--tags", "origin", "main");
    if (git("rev-parse", "--abbrev-ref", "HEAD").trim() !== "main") throw new Error("not on main");
    git("merge", "--ff-only", "--quiet", "origin/main");
    if (git("rev-parse", "HEAD") !== git("rev-parse", "origin/main")) throw new Error("local main has commits origin does not");
    level = true;
    sh(["bun", "install", "--frozen-lockfile"], { allowFail: true });

    // A version on main without its npm package, GitHub release or recorded hashes is an unfinished release, from an earlier run or a person. Finish it first.
    const current = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).version as string;
    const registry = sh(["npm", "view", PACKAGE, "versions", "--json", "--prefer-online"]);
    const onNpm = (JSON.parse(registry.out) as string[]).includes(current);
    const recorded = readFileSync(resolve(root, "release-history.json"), "utf8").includes(`"v${current}"`);
    const page = sh(["gh", "release", "view", `v${current}`], { allowFail: true });
    if (!onNpm || !recorded || (page.code !== 0 && /not found/i.test(page.err))) {
      // npm records the commit a version was published from. An unpublished version ships from main as it stands.
      const sha = (onNpm && sh(["npm", "view", `${PACKAGE}@${current}`, "gitHead"], { allowFail: true }).out.trim()) || git("rev-parse", "HEAD").trim();
      if (dryRun) { finish("would-finish-release", { version: current, sha }, false); process.exit(0); }
      await release(current, sha, `release ${current}`);
      finish("released", { version: current, sha, resumed: true }, false);
      process.exit(0);
    }

    const scan = JSON.parse(sh(["bun", "scripts/scout.ts", "--state", seen, "--digest", digest, "--window-days", String(Number(process.env.ASTACK_WINDOW_DAYS) || 7)]).out.trim().split("\n").pop()!);
    unread = [...scan.failed, ...scan.skipped];
    if (!scan.new) { finish("quiet"); process.exit(0); }

    const base = git("rev-parse", "HEAD").trim();
    // The whole checkout as one tree id: tracked, untracked, binary, and whatever a model step committed.
    const staged = () => { git("add", "-A"); return git("write-tree").trim(); };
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
      git("reset", "--quiet", base);
      reason = existsSync(decision) ? readFileSync(decision, "utf8").trim() : "";
      const files = git("status", "--porcelain", "--untracked-files=all").split("\n").filter(Boolean).map(line => line.slice(3).replace(/^"|"$/g, "").split(" -> ").pop()!);
      if (!files.length) { finish("noop", { new: scan.new, reason: reason.split("\n")[0] ?? "", ...(firstReview ? { firstReview } : {}) }); process.exit(0); }

      const tree = staged();
      patch = git("diff", "--cached", "--no-ext-diff", "--no-textconv", "--no-color", "--text", base);
      const tracked = git("ls-files", "-z", "--", "*.md", "sources.json").split("\0").filter(Boolean);
      const head = (file: string) => sh(["git", "show", `HEAD:${file}`], { allowFail: true }).out;
      const versioned = files.filter(file => VERSION_ONLY.test(file) || file === "package.json");
      const checked = gate({ files, added: addedLines(patch),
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
      if (git("rev-parse", "HEAD").trim() !== base || staged() !== tree) reject(["the checkout changed during review"]);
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
    if (level) discard();
    finish("failed", { error: (error as Error).message }, false);
    process.exit(1);
  }
}
