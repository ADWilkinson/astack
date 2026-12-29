#!/usr/bin/env node
import {
  accessSync, chmodSync, closeSync, constants, existsSync, lstatSync, mkdirSync, openSync,
  readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const agentFolders = { claude: ".claude/skills", codex: ".agents/skills", cursor: ".cursor/skills" };
type Agent = keyof typeof agentFolders;
type Scope = "project" | "global";
type Entry = { name: string; summary: string; example?: string };
type File = { path: string; data: Buffer; mode: number };
type Tree = { files: File[]; directories: string[] };
type Source = { name: string; tree: Tree; hash: string };
type Release = { package: string; version: string };
type Receipt = Release & { time: string; selection: "all" | string[]; skills: Record<string, string>; versions?: Record<string, string> };
type Destination = { agent: Agent; base: string; folder: string };
type Installation = Destination & { linked: boolean; receipt?: Receipt; contents?: string; newer?: Set<string> };
type Status = "current" | "upgrade" | "newer" | "modified" | "missing" | "linked";
type Skill = Source & { agent: Agent; base: string; target: string; status: Status; existing?: ReturnType<typeof info>; installedHash?: string };
export type Options = {
  command: "help" | "version" | "list" | "status" | "install" | "update" | "doctor";
  agents: Agent[]; scope: Scope; skills: string[]; force: boolean; dryRun: boolean; json: boolean; strict: boolean;
};
export type Runtime = { packageRoot?: string; cwd?: string; home?: string; claudeConfig?: string };
export type Result = { code: number; stdout: string; stderr: string };
type Plan = Skill & { action: "install" | "replace" | "skip" };
type OwnedDirectory = { path: string; dev: number; ino: number };
type Change = Plan & { stage?: OwnedDirectory; backup?: OwnedDirectory; committed?: OwnedDirectory };
type ReceiptChange = { base: string; path: string; before?: string; after: string; written?: boolean };

class CliError extends Error {
  constructor(message: string, readonly code = 1) { super(message); }
}
class LinkedDestination extends CliError {}
const skillName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const receiptName = ".astack-receipt.json";
// The skills in every release from before receipts (0.5.0 to 0.15.1). Anything newer can be missing from a full install.
const beforeReceipts = new Set(["astack", "context", "deslop", "discoverability", "dogfood", "instrument", "launch", "oneshot", "ship", "web-design", "web-graphics"]);
// Most people run this through npx, so advice names the command they can paste.
const npx = "npx astack-skills@latest";
const help = `astack: install the standalone skill package

Usage:
  ${npx} list [--json]
  ${npx} status --agent claude|codex|cursor|all [--scope SCOPE] [--skill NAME] [--json]
  ${npx} install --agent claude|codex|cursor|all [options]
  ${npx} update --agent claude|codex|cursor|all [--scope SCOPE] [--dry-run] [--force] [--json]
  ${npx} doctor [--strict] [--json]

Options:
  --scope project|global   Destination scope (default: project)
  --skill NAME[,NAME]      Select skills; repeatable (default: all)
  --dry-run                Show the plan without writing files
  --force                  Replace existing regular skill folders
  --strict                 Fail doctor if Node 22+ or Chrome is unavailable
  --json                   Emit a machine-readable result
  --help                   Show this help
  --version                Show the package version

Project destinations are .claude/skills, .agents/skills and .cursor/skills.
Global scope uses those paths under the user's home, except that Claude's
follow CLAUDE_CONFIG_DIR when it is set. The all target installs for Claude
and Codex. The Grok Build desktop app (formerly Cursor) also
reads those folders.

Install skips matching skills and requires --force to replace differing
folders. Update uses the receipt to replace unmodified copies and requires
--force for local changes or to go back to an older release. Symlinked
destinations are left untouched.
`;

function within(base: string, target: string): boolean {
  const rel = relative(base, target);
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`));
}
function info(path: string) { return lstatSync(path, { throwIfNoEntry: false }); }
function validateName(name: unknown): asserts name is string {
  if (typeof name !== "string" || name.length > 64 || !skillName.test(name))
    throw new CliError(`Invalid skill name; use a published name from ${npx} list`, 2);
}
function jsonFile(path: string): any {
  try { return JSON.parse(readFileSync(path, "utf8")); }
  catch { throw new CliError(`Cannot read package metadata: ${path}`); }
}
function packageRoot(override?: string): string {
  const path = realpathSync(override ?? resolve(dirname(realpathSync(fileURLToPath(import.meta.url))), ".."));
  if (!existsSync(resolve(path, "catalog.json")) || !existsSync(resolve(path, "skills")))
    throw new CliError("The installed package is incomplete: catalog.json and skills/ are required");
  return path;
}
function catalogue(root: string): Entry[] {
  const metadata = jsonFile(resolve(root, "catalog.json"));
  const entries = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata.skills : undefined;
  if (!Array.isArray(entries) || !entries.length) throw new CliError("Invalid package catalogue");
  const seen = new Set<string>();
  for (const entry of entries) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry) ||
        typeof entry.name !== "string" || entry.name.length > 64 || !skillName.test(entry.name) ||
        seen.has(entry.name) || typeof entry.summary !== "string") throw new CliError("Invalid package catalogue");
    seen.add(entry.name);
  }
  return entries;
}

export function parseArguments(args: string[]): Options {
  const options: Options = { command: "help", agents: [], scope: "project", skills: [], force: false, dryRun: false, json: false, strict: false };
  if (!args.length) return options;
  if (args.includes("--help") || args.includes("-h")) return options;
  if (args.length === 1 && args[0] === "--version") return { ...options, command: "version" };
  const command = args[0];
  if (command !== "list" && command !== "status" && command !== "install" && command !== "update" && command !== "doctor")
    throw new CliError(`Unknown command: ${command}. Run ${npx} --help`, 2);
  options.command = command;
  const take = (index: number, inline: string | undefined, flag: string): [string, number] => {
    const value = inline ?? args[index + 1];
    if (!value || value.startsWith("--")) throw new CliError(`Missing value for ${flag}`, 2);
    return [value, inline === undefined ? index + 1 : index];
  };
  for (let i = 1; i < args.length; i++) {
    const arg = args[i]!;
    const equal = arg.indexOf("=");
    const flag = equal < 0 ? arg : arg.slice(0, equal);
    const inline = equal < 0 ? undefined : arg.slice(equal + 1);
    if (command === "list" && flag !== "--json") throw new CliError("astack list accepts only --json", 2);
    if (command === "doctor" && flag !== "--json" && flag !== "--strict") throw new CliError("astack doctor accepts only --json and --strict", 2);
    if (command === "update" && flag === "--skill") throw new CliError("astack update uses the installed selection and does not accept --skill", 2);
    if (command === "status" && (flag === "--force" || flag === "--dry-run"))
      throw new CliError(`astack status is read-only and does not accept ${flag}`, 2);
    if (["--force", "--dry-run", "--json"].includes(flag) || (command === "doctor" && flag === "--strict")) {
      if (inline !== undefined) throw new CliError(`${flag} does not take a value`, 2);
      if (flag === "--force") options.force = true;
      if (flag === "--dry-run") options.dryRun = true;
      if (flag === "--json") options.json = true;
      if (flag === "--strict") options.strict = true;
    } else if (flag === "--agent") {
      const [value, end] = take(i, inline, flag); i = end;
      const values = value.split(",");
      if (values.some(value => value !== "all" && !Object.hasOwn(agentFolders, value)))
        throw new CliError("--agent must be claude, codex, cursor or all", 2);
      options.agents.push(...values.flatMap(value => value === "all" ? ["claude", "codex"] as Agent[] : [value as Agent]));
    } else if (flag === "--scope") {
      const [value, end] = take(i, inline, flag); i = end;
      if (value !== "project" && value !== "global") throw new CliError("--scope must be project or global", 2);
      options.scope = value;
    } else if (flag === "--skill") {
      const [value, end] = take(i, inline, flag); i = end;
      const values = value.split(",");
      for (const name of values) validateName(name);
      options.skills.push(...values);
    } else throw new CliError(`Unknown option: ${arg}`, 2);
  }
  options.agents = [...new Set(options.agents)];
  options.skills = [...new Set(options.skills)];
  if (command !== "list" && command !== "doctor" && !options.agents.length)
    throw new CliError(`Choose who to install for, such as ${npx} ${command} --agent all, or name claude, codex or cursor`, 2);
  return options;
}

function assertSafePath(base: string, target: string): void {
  if (!within(base, target)) throw new CliError("Destination escapes the selected installation root");
  const root = info(base);
  if (!root || root.isSymbolicLink() || !root.isDirectory()) throw new CliError(`Installation root changed: ${base}`);
  let path = base;
  const segments = relative(base, target).split(sep).filter(Boolean);
  for (const segment of segments) {
    path = resolve(path, segment);
    const stat = info(path);
    if (stat?.isSymbolicLink()) throw new LinkedDestination(`Refusing symlinked destination: ${path}`);
    if (stat && !stat.isDirectory()) throw new CliError(`Destination component is not a directory: ${path}`);
  }
}
function directoryIdentity(path: string): OwnedDirectory {
  const stat = info(path);
  if (!stat?.isDirectory() || stat.isSymbolicLink()) throw new CliError(`Expected a regular directory: ${path}`);
  return { path, dev: stat.dev, ino: stat.ino };
}
function assertOwnedDirectory(base: string, directory: OwnedDirectory): void {
  assertSafePath(base, directory.path);
  const stat = info(directory.path);
  if (!stat || stat.dev !== directory.dev || stat.ino !== directory.ino)
    throw new CliError(`Directory changed; preserving it: ${directory.path}`);
}
// Finder writes .DS_Store into any folder someone opens. It is not an edit.
const finderFile = ".DS_Store";
// Nor is the ._ file macOS keeps beside each file on a disk that cannot hold its metadata, such as exFAT. Anyone can
// name a file that way, so it counts only with the marker macOS starts them with.
const macMetadata = (name: string, data: Buffer) => name.startsWith("._") && data.length >= 4 && data.readUInt32BE(0) === 0x00051607;
export function snapshot(source: string): Tree {
  const files: File[] = [];
  const directories: string[] = [];
  const visit = (path: string) => {
    const stat = info(path);
    if (!stat || stat.isSymbolicLink()) throw new CliError(`Package resources must not be symlinks: ${path}`);
    if (stat.isDirectory()) {
      if (path !== source) directories.push(relative(source, path));
      for (const name of readdirSync(path).sort()) if (name !== finderFile) visit(resolve(path, name));
    } else if (stat.isFile()) {
      const data = readFileSync(path);
      if (!macMetadata(basename(path), data)) files.push({ path: relative(source, path), data, mode: stat.mode & 0o777 });
    } else throw new CliError(`Unsupported package resource: ${path}`);
  };
  visit(source);
  if (!files.some(file => file.path === "SKILL.md")) throw new CliError(`Missing SKILL.md in ${source}`);
  return { files, directories };
}
export function treeHash(tree: Tree): string {
  const digest = createHash("sha256");
  const path = (value: string) => value.split(sep).join("/");
  for (const directory of tree.directories.map(path).sort()) digest.update(`d\0${directory}\0`);
  const files = tree.files.map(file => ({ ...file, path: path(file.path) }));
  files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  for (const file of files) {
    digest.update(`f\0${file.path}\0${file.mode & 0o111}\0${file.data.length}\0`);
    digest.update(file.data);
  }
  return digest.digest("hex");
}
function installedHash(target: string): string | undefined {
  try { return treeHash(snapshot(target)); }
  catch { return undefined; }
}
// The folder's hash as it stands, then the hashes it would have if only the disk or Git had changed it. Executable bits
// and line endings are all this looks past, so a folder with any other difference matches none of them.
function installedHashes(target: string, published: Tree): string[] {
  let tree: Tree;
  try { tree = snapshot(target); }
  catch { return []; }
  const modes = new Map(published.files.map(file => [file.path, file.mode]));
  const variants = [tree.files];
  // WSL's /mnt/c and exFAT show every file as executable, which hides the ones that were published that way.
  if (tree.files.every(file => file.mode & 0o111)) variants.push(
    tree.files.map(file => ({ ...file, mode: modes.get(file.path) ?? 0 })), tree.files.map(file => ({ ...file, mode: 0 })));
  // Git on Windows checks text out with CRLF line endings. Like Git, leave a file with a NUL byte alone.
  const lf = (file: File): File => file.data.includes(0) ? file
    : { ...file, data: Buffer.from(file.data.toString("latin1").replaceAll("\r\n", "\n"), "latin1") };
  return variants.flatMap(files => [files, files.map(lf)]).map(files => treeHash({ ...tree, files }));
}
function packageSources(root: string, entries: Entry[], selected: string[]): Source[] {
  const available = new Set(entries.map(entry => entry.name));
  const names = selected.length ? selected : [...available];
  return names.map(name => {
    if (!available.has(name)) throw new CliError(`Unknown skill: ${name}. Run ${npx} list`, 2);
    const source = resolve(root, "skills", name);
    if (info(resolve(root, "skills"))?.isSymbolicLink() || !within(root, realpathSync(source)))
      throw new CliError("Package skill source escapes its installation");
    const tree = snapshot(source);
    return { name, tree, hash: treeHash(tree) };
  });
}
function scopeRoot(scope: Scope, runtime: Runtime): string {
  return scope === "global" ? runtime.home ?? homedir() : runtime.cwd ?? process.cwd();
}
// A caller that supplies its own home supplies the whole environment, so the real variable stays out of it.
const claudeConfig = (runtime: Runtime) => runtime.home === undefined ? process.env.CLAUDE_CONFIG_DIR : runtime.claudeConfig;
function destination(agent: Agent, scope: Scope, runtime: Runtime): Destination {
  const home = realpathSync(scopeRoot(scope, runtime));
  const usual = { agent, base: home, folder: resolve(home, agentFolders[agent]) };
  const config = agent === "claude" && scope === "global" ? claudeConfig(runtime) : undefined;
  if (!config) return usual;
  // Claude Code makes this folder on its first run, so it may not exist yet: start from the nearest parent that does.
  let parent = resolve(config);
  while (!existsSync(parent)) parent = dirname(parent);
  const base = realpathSync(parent);
  if (!statSync(base).isDirectory()) throw new CliError(`CLAUDE_CONFIG_DIR is not a folder: ${config}. Nothing changed`);
  const folder = resolve(base, relative(parent, resolve(config)), "skills");
  // Several accounts can link to one skills folder. That is the usual install, not a linked destination to leave alone.
  const real = (path: string) => { try { return realpathSync(path); } catch { return undefined; } };
  return info(folder)?.isSymbolicLink() && real(folder) !== undefined && real(folder) === real(usual.folder) ? usual : { agent, base, folder };
}
// With CLAUDE_CONFIG_DIR newly set, or newly followed, the copies in the home folder stay where they are. Say so.
function strandedNote(claude: Skill[], scope: Scope, runtime: Runtime): string {
  const linked = claude.some(skill => skill.status === "linked");
  if (scope !== "global" || !claude.length || !claude.every(skill => skill.status === "missing" || skill.status === "linked")) return "";
  const usual = resolve(realpathSync(scopeRoot(scope, runtime)), agentFolders.claude);
  const folder = dirname(claude[0]!.target);
  if (folder === usual || !claude.some(skill => existsSync(resolve(usual, skill.name, "SKILL.md")))) return "";
  return `CLAUDE_CONFIG_DIR is set, so Claude Code reads ${folder}. ` + (linked
    ? `The skills there are links, which astack leaves alone. To manage the copies in ${usual}, run this with the variable unset.`
    : `astack is not installed there. The copies in ${usual} were left alone. Run install --agent claude --scope global to add the skills here, or unset the variable to manage the other copies.`);
}
function receiptContents(base: string, path: string): string | undefined {
  assertSafePath(base, dirname(path));
  const stat = info(path);
  if (!stat) return undefined;
  if (stat.isSymbolicLink()) throw new CliError(`Refusing symlinked receipt: ${path}`);
  if (!stat.isFile()) throw new CliError(`Receipt is not a regular file: ${path}`);
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try { return readFileSync(fd, "utf8"); }
  finally { closeSync(fd); }
}
const releaseVersion = /^(\d+)\.(\d+)\.(\d+)$/;
function validVersion(value: unknown): value is string {
  return typeof value === "string" && releaseVersion.test(value);
}
function newerThan(version: string, other: string): boolean {
  const [a, b] = [version, other].map(value => releaseVersion.exec(value)?.slice(1).map(Number));
  const at = a && b ? a.findIndex((part, index) => part !== b[index]) : -1;
  return at >= 0 && a![at]! > b![at]!;
}
// Single-release receipts, including those from older clients, have one version for all recorded hashes.
function receiptVersions(receipt: Receipt): Record<string, string> {
  return receipt.versions ?? Object.fromEntries(Object.keys(receipt.skills).map(name => [name, receipt.version]));
}
function validVersions({ skills, version, versions }: Receipt): boolean {
  if (!validVersion(version)) return false;
  if (versions === undefined) return true;
  return !!versions && typeof versions === "object" && !Array.isArray(versions) &&
    Object.keys(versions).length === Object.keys(skills).length &&
    Object.values(versions).includes(version) &&
    Object.entries(versions).every(([name, value]) =>
      Object.hasOwn(skills, name) && validVersion(value) && !newerThan(value, version));
}
function readInstallation(destination: Destination, release: Release, allowLinked: boolean): Installation {
  const { base, folder } = destination;
  try { assertSafePath(base, folder); }
  catch (error) {
    if (allowLinked && error instanceof LinkedDestination) return { ...destination, linked: true };
    throw error;
  }
  const path = resolve(folder, receiptName);
  const contents = receiptContents(base, path);
  if (contents === undefined) return { ...destination, linked: false };
  let receipt: Receipt;
  try {
    receipt = JSON.parse(contents);
    if (receipt?.package !== release.package ||
        typeof receipt.time !== "string" || !Number.isFinite(Date.parse(receipt.time)) ||
        (receipt.selection !== "all" && (!Array.isArray(receipt.selection) ||
          !receipt.selection.every(name => typeof name === "string" && name.length <= 64 && skillName.test(name)))) ||
        !receipt.skills || typeof receipt.skills !== "object" || Array.isArray(receipt.skills) ||
        Object.entries(receipt.skills).some(([name, hash]) =>
          name.length > 64 || !skillName.test(name) || typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash)) ||
        !validVersions(receipt))
      throw new Error();
  } catch { throw new CliError(`Invalid astack receipt: ${path}. Delete that file and run the command again; it only records what was installed`); }
  const newer = new Set(Object.entries(receiptVersions(receipt))
    .filter(([, version]) => newerThan(version, release.version)).map(([name]) => name));
  return { ...destination, linked: false, receipt, contents, newer };
}
type History = Record<string, string[]>;
// Tree hashes of every skill as published in earlier releases. A copy with no
// receipt that matches one of them is an unedited older release, safe to upgrade.
function releaseHistory(root: string): History {
  const path = resolve(root, "release-history.json");
  if (!existsSync(path)) return {};
  const data = jsonFile(path)?.skills;
  if (!data || typeof data !== "object" || Array.isArray(data) || Object.values(data).some(list =>
    !Array.isArray(list) || list.some(hash => typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash))))
    throw new CliError(`Invalid release history: ${path}`);
  return data;
}
function inspectSkill(installation: Installation, source: Source, history: History): Skill {
  const { agent, base, folder, receipt, linked } = installation;
  const target = resolve(folder, source.name);
  const skill = { ...source, agent, base, target };
  if (linked) return { ...skill, status: "linked" };
  try { assertSafePath(base, folder); }
  catch (error) {
    if (error instanceof LinkedDestination) return { ...skill, status: "linked" };
    throw error;
  }
  const existing = info(target);
  if (!existing) return { ...skill, status: "missing" };
  if (existing.isSymbolicLink()) return { ...skill, status: "linked" };
  const hashes = existing.isDirectory() ? installedHashes(target, source.tree) : [];
  const status = hashes.includes(source.hash) ? "current"
    : hashes.some(hash => hash === receipt?.skills[source.name]) ? (installation.newer?.has(source.name) ? "newer" : "upgrade")
    : hashes.some(hash => history[source.name]?.includes(hash)) ? "upgrade" : "modified";
  return { ...skill, status, existing, installedHash: hashes[0] };
}
function replaceReceipt(base: string, path: string, before: string | undefined, after: string | undefined): void {
  assertSafePath(base, dirname(path));
  const parent = directoryIdentity(dirname(path));
  const check = () => {
    assertOwnedDirectory(base, parent);
    if (receiptContents(base, path) !== before) throw new CliError(`Receipt changed; preserving it: ${path}`);
  };
  check();
  if (after === undefined) { unlinkSync(path); return; }
  const temp = resolve(parent.path, `.astack-receipt-${randomUUID()}.tmp`);
  let created = false;
  try {
    const fd = openSync(temp, "wx", 0o600);
    created = true;
    try { writeFileSync(fd, after); }
    finally { closeSync(fd); }
    check();
    renameSync(temp, path);
    created = false;
  } finally {
    if (created) {
      assertOwnedDirectory(base, parent);
      unlinkSync(temp);
    }
  }
}
// The writes are synchronous, so a signal that has a listener waits until they are done. With none, Ctrl-C would
// stop Node between two of them and leave a skill moved aside or half staged.
function uninterrupted(work: () => void): void {
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  const wait = () => {};
  for (const signal of signals) process.on(signal, wait);
  try { work(); }
  finally { for (const signal of signals) process.off(signal, wait); }
}
function applyPlan(plan: Plan[], receipts: ReceiptChange[]): void {
  const changes: Change[] = plan.filter(item => item.action !== "skip").map(item => ({ ...item }));
  const createdParents: { base: string; directory: OwnedDirectory }[] = [];
  const ensureParents = (base: string, target: string) => {
    let path = base;
    for (const segment of relative(base, dirname(target)).split(sep).filter(Boolean)) {
      path = resolve(path, segment);
      assertSafePath(base, path);
      if (!info(path)) { mkdirSync(path); createdParents.push({ base, directory: directoryIdentity(path) }); }
    }
  };
  try {
    for (const change of changes) {
      assertSafePath(change.base, change.target);
      ensureParents(change.base, change.target);
      const stage = resolve(dirname(change.target), `.astack-stage-${change.name}-${randomUUID()}`);
      mkdirSync(stage);
      change.stage = directoryIdentity(stage);
      for (const directory of change.tree.directories) mkdirSync(resolve(stage, directory), { recursive: true });
      for (const file of change.tree.files) {
        const destination = resolve(stage, file.path);
        if (!within(stage, destination)) throw new CliError("Package resource escapes its skill");
        mkdirSync(dirname(destination), { recursive: true });
        writeFileSync(destination, file.data, { flag: "wx", mode: file.mode });
        chmodSync(destination, file.mode);
      }
    }
    for (const change of changes) {
      assertSafePath(change.base, change.target);
      const current = info(change.target);
      if (current && change.action === "install") throw new CliError(`Destination appeared during installation: ${change.target}`);
      if (change.action === "replace" && (!current || current.dev !== change.existing?.dev ||
          current.ino !== change.existing?.ino || installedHash(change.target) !== change.installedHash))
        throw new CliError(`Destination changed during installation: ${change.target}`);
      if (current) {
        const backup = resolve(dirname(change.target), `.astack-backup-${change.name}-${randomUUID()}`);
        renameSync(change.target, backup);
        change.backup = { path: backup, dev: current.dev, ino: current.ino };
      }
      assertOwnedDirectory(change.base, change.stage!);
      renameSync(change.stage!.path, change.target);
      change.committed = { ...change.stage!, path: change.target };
      change.stage = undefined;
    }
    for (const receipt of receipts) {
      replaceReceipt(receipt.base, receipt.path, receipt.before, receipt.after);
      receipt.written = true;
    }
  } catch (error) {
    const failures: string[] = [];
    const recover = (operation: () => void) => {
      try { operation(); }
      catch (error) { failures.push(error instanceof Error ? error.message : String(error)); }
    };
    for (const receipt of [...receipts].reverse()) if (receipt.written) recover(() => {
      replaceReceipt(receipt.base, receipt.path, receipt.after, receipt.before);
    });
    for (const change of [...changes].reverse()) {
      if (change.committed) recover(() => {
        assertOwnedDirectory(change.base, change.committed!);
        rmSync(change.target, { recursive: true });
      });
      if (change.backup) recover(() => {
        assertOwnedDirectory(change.base, change.backup!);
        assertSafePath(change.base, change.target);
        if (info(change.target)) throw new CliError(`Cannot restore backup over a changed destination: ${change.target}`);
        renameSync(change.backup!.path, change.target);
      });
      if (change.stage) recover(() => {
        assertOwnedDirectory(change.base, change.stage!);
        rmSync(change.stage!.path, { recursive: true });
      });
    }
    for (const { base, directory } of createdParents.reverse()) recover(() => {
      assertOwnedDirectory(base, directory);
      if (!readdirSync(directory.path).length) rmSync(directory.path, { recursive: true });
    });
    if (failures.length) {
      const cause = error instanceof Error ? error.message : String(error);
      throw new CliError(`${cause}\nRollback incomplete; backup and staging folders were preserved where cleanup was unsafe:\n${[...new Set(failures)].join("\n")}`);
    }
    throw error;
  }
  for (const change of changes) if (change.backup) {
    try {
      assertOwnedDirectory(change.base, change.backup);
      rmSync(change.backup.path, { recursive: true });
    } catch (error) {
      throw new CliError(`Skills were installed, but a backup could not be safely removed: ${change.backup.path}\n${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

function sameSelection(a: Receipt["selection"], b: Receipt["selection"]): boolean {
  if (a === "all" || b === "all") return a === b;
  const names = new Set(a);
  return names.size === new Set(b).size && b.every(name => names.has(name));
}
function receiptPlan(installation: Installation, release: Release, plan: Plan[], selection?: Receipt["selection"]): ReceiptChange[] {
  const recorded = plan.filter(item => item.action !== "skip" || item.status === "current");
  if (!recorded.length) return [];
  const previous = installation.receipt;
  const selected = selection ?? previous?.selection ?? recorded.map(item => item.name);
  let changed = !previous || !sameSelection(previous.selection, selected);
  // A selected install only observes its own folders. Preserve the release of every other hash.
  const versions: Record<string, string> = previous ? { ...receiptVersions(previous) } : {};
  for (const item of recorded) {
    // An older package can contain identical bytes. A no-op must not lower their recorded version.
    const sameHash = previous?.skills[item.name] === item.hash;
    if (item.action === "skip" && sameHash && installation.newer?.has(item.name)) continue;
    // A repair refreshes the receipt even when it restores the recorded hash.
    if (item.action !== "skip" || !sameHash || versions[item.name] !== release.version) changed = true;
    versions[item.name] = release.version;
  }
  if (!changed) return [];
  const latest = Object.values(versions).reduce((a, b) => newerThan(b, a) ? b : a, release.version);
  const receipt: Receipt = {
    ...release,
    version: latest,
    ...(Object.values(versions).some(version => version !== latest) ? { versions } : {}),
    time: new Date().toISOString(),
    selection: selected,
    skills: { ...previous?.skills, ...Object.fromEntries(recorded.map(item => [item.name, item.hash])) },
  };
  return [{ base: installation.base, path: resolve(installation.folder, receiptName),
    before: installation.contents, after: `${JSON.stringify(receipt, null, 2)}\n` }];
}
function executable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch { return false; }
}
function onPath(name: string): string | null {
  const extensions = process.platform === "win32" ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM").split(";") : [""];
  for (const dir of (process.env.PATH ?? "").split(delimiter).filter(Boolean)) {
    for (const extension of extensions) {
      const path = resolve(dir, name + extension);
      if (executable(path)) return path;
    }
  }
  return null;
}
function doctor(options: Options, release: Release, sources: Source[], history: History, runtime: Runtime): Result {
  // Match the browser paths in shared/scripts/chrome.mjs.
  const chrome = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
    "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser",
    "/opt/pw-browsers/chromium",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  ].find(path => path && executable(path)) ?? null;
  const gh = onPath("gh");
  // An out-of-range proxy port fails before connecting. Disable gh's update checks and token refresh.
  const proxy = "http://127.0.0.1:65536";
  const ghOptions = { stdio: "ignore" as const, timeout: 5000, windowsHide: true, env: {
    ...process.env, HTTP_PROXY: proxy, HTTPS_PROXY: proxy, http_proxy: proxy, https_proxy: proxy,
    NO_PROXY: "", no_proxy: "", GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", GH_NO_EXTENSION_UPDATE_NOTIFIER: "1",
  } };
  const signedIn = (...flags: string[]) => !!gh && spawnSync(gh, ["auth", "token", ...flags], ghOptions).status === 0;
  const major = Number(process.versions.node.split(".")[0]);
  const browserScripts = ["shoot.mjs", "render-gate.mjs", "film.mjs", "pdf.mjs", "taste.mjs", "fi.mjs"];
  const tools = {
    node: { version: process.versions.node, cli: major >= 20, scriptsReady: major >= 22,
      scripts: [...browserScripts, "pr-state.mjs", "verify-live.mjs", "page-audit.mjs", "slop-scan.mjs", "iso.mjs", "modern-web.mjs", "fix-history.mjs"] },
    chrome: { path: chrome, scripts: browserScripts },
    // gh before 2.103 has no --no-refresh and nothing to refresh.
    gh: { path: gh, credentialFound: signedIn("--no-refresh") || signedIn(), scripts: ["pr-state.mjs"] },
    ffmpeg: { path: onPath("ffmpeg"), scripts: ["film.mjs", "fi.mjs"] },
    npm: { path: onPath("npm"), scripts: ["modern-web.mjs"] },
    git: { path: onPath("git"), scripts: ["pr-state.mjs", "fix-history.mjs"] },
  };
  const agents = Object.keys(agentFolders) as Agent[];
  const installations = (["project", "global"] as const).flatMap(scope => {
    return agents.map(agent => {
      const summary = { agent, scope, target: resolve(scopeRoot(scope, runtime), agentFolders[agent]), version: null as string | null,
        counts: { current: 0, upgrade: 0, newer: 0, modified: 0, missing: 0, linked: 0 } };
      try {
        const installation = readInstallation(destination(agent, scope, runtime), release, true);
        summary.target = installation.folder;
        summary.version = installation.receipt?.version ?? null;
        for (const source of sources) summary.counts[inspectSkill(installation, source, history).status]++;
        return summary;
      } catch (error) {
        return { ...summary, error: error instanceof Error ? error.message : String(error) };
      }
    });
  });
  const code = options.strict && (!tools.node.scriptsReady || !chrome) ? 1 : 0;
  const lines = [
    `Node ${tools.node.version} (CLI needs 20+, scripts need 22+): ${tools.node.scripts.join(", ")}`,
    ...Object.entries({ chrome: tools.chrome, gh: tools.gh, ffmpeg: tools.ffmpeg, npm: tools.npm, git: tools.git })
      .map(([name, tool]) => `${name}: ${tool.path ?? "missing"}${name === "gh" && tool.path
        ? ` (${tools.gh.credentialFound ? "signed in locally; not validated online" : "not signed in: run gh auth login"})` : ""} — ${tool.scripts.join(", ")}`),
    ...installations.map(item => `${item.agent} ${item.scope} (${item.version ?? "no receipt"}): ${"error" in item
      ? item.error : Object.entries(item.counts).map(([state, count]) => `${count} ${state}`).join(", ")}`),
  ];
  return { code, stdout: `${options.json ? JSON.stringify({ ...release, tools, installations }) : lines.join("\n")}\n`, stderr: "" };
}

export function runCLI(args: string[], runtime: Runtime = {}): Result {
  try {
    const options = parseArguments(args);
    if (options.command === "help") return { code: 0, stdout: help, stderr: "" };
    const root = packageRoot(runtime.packageRoot);
    const pkg = jsonFile(resolve(root, "package.json"));
    if (!pkg || typeof pkg !== "object" || Array.isArray(pkg) ||
        typeof pkg.name !== "string" || !pkg.name || !validVersion(pkg.version))
      throw new CliError("Invalid package metadata: expected a name and an x.y.z version");
    if (options.command === "version") return { code: 0, stdout: `${pkg.version}\n`, stderr: "" };
    const release = { package: pkg.name, version: pkg.version };
    const skills = catalogue(root);
    if (options.command === "list") {
      return { code: 0, stdout: options.json ? `${JSON.stringify({ ...release, skills })}\n`
        : `${skills.map(entry => `${entry.name}\t${entry.summary}`).join("\n")}\n`, stderr: "" };
    }
    const sources = packageSources(root, skills, options.skills);
    const history = releaseHistory(root);
    if (options.command === "doctor") return doctor(options, release, sources, history, runtime);
    const installs = options.agents.map(agent => readInstallation(destination(agent, options.scope, runtime), release, options.command !== "install"));
    const assessed = installs.flatMap(installation => sources.map(source => ({ installation, skill: inspectSkill(installation, source, history) })));
    const note = strandedNote(assessed.map(item => item.skill).filter(skill => skill.agent === "claude"), options.scope, runtime);
    // An install that predates receipts counts as a full install when every skill they all shipped is present.
    const legacyAll = new Set(installs.filter(installation => !installation.receipt && !installation.linked &&
      assessed.some(({ installation: owner, skill }) => owner === installation && skill.status !== "missing") &&
      assessed.every(({ installation: owner, skill }) => owner !== installation || !beforeReceipts.has(skill.name) || skill.status !== "missing")));
    if (options.command === "status") {
      const installations = assessed.map(({ installation, skill: { agent, name, target, status } }) => ({
        agent, skill: name, target,
        status: status === "current" ? "matching" : status === "modified" && !installation.receipt ? "different" : status,
      }));
      const stdout = options.json
        ? JSON.stringify({ ...release, installations, ...(note ? { note } : {}) })
        : [...installations.map(item => `${item.status}: ${item.agent}/${item.skill} -> ${item.target}`), ...(note ? [note] : [])].join("\n");
      return { code: 0, stdout: `${stdout}\n`, stderr: "" };
    }
    const updating = options.command === "update";
    const plan = assessed.map(({ installation, skill }): Plan => {
      const { status, target } = skill;
      const differs = status === "modified" || status === "upgrade" || status === "newer";
      if (!updating) {
        assertSafePath(skill.base, target);
        if (differs && !options.force)
          throw new CliError(`Existing skill differs: ${target}. Nothing changed; use --force to replace this selected folder`);
      }
      if (status === "missing" && (!updating || installation.receipt?.selection === "all" || legacyAll.has(installation)))
        return { ...skill, action: "install" };
      if ((status === "upgrade" && updating) || (options.force && skill.existing?.isDirectory() && skill.installedHash !== skill.hash))
        return { ...skill, action: "replace" };
      return { ...skill, action: "skip" };
    });
    if (!options.dryRun) {
      const selection = updating ? undefined : options.skills.length ? options.skills : "all";
      // Reinstalling one skill of a full install does not give up the skills later releases add. Only a receipt can say
      // the install was full: with --skill, legacyAll has looked at nothing but the named skills.
      const receipts = installs.flatMap(installation =>
        receiptPlan(installation, release, plan.filter(item => item.agent === installation.agent),
          installation.receipt?.selection === "all" ? "all" : selection ?? (legacyAll.has(installation) ? "all" : undefined)));
      uninterrupted(() => applyPlan(plan, receipts));
    }
    if (updating) {
      const actions = plan.map(({ agent, name, target, action, status }) => ({
        agent, skill: name, target, action, status: status === "missing" && action === "skip" ? "available" : status,
      }));
      const left = (status: Status) => plan.filter(item => item.status === status && item.action === "skip");
      const blocked = [...left("modified"), ...left("newer")];
      const summary = { install: 0, replace: 0, skip: 0, blocked: blocked.length };
      for (const { action } of actions) summary[action]++;
      const code = blocked.length ? 1 : 0;
      const error = !blocked.length ? "" : options.force
        ? "Modified destinations must be regular skill folders for --force to replace them."
        : [left("modified").length && "Modified skills were left untouched. Use --force to replace modified skill folders.",
          left("newer").length && `Skills from a later release than ${pkg.version} were left untouched. Run npx ${pkg.name}@latest update, or use --force to go back to ${pkg.version}.`]
          .filter(Boolean).join("\n");
      const lines = actions.map(item => `${item.status}: ${item.agent}/${item.skill} -> ${item.target} (${item.action})`);
      lines.push(`${options.dryRun ? "Plan" : "Update"}: ${summary.install} install, ${summary.replace} replace, ${summary.skip} skip, ${summary.blocked} blocked`);
      if (note) lines.push(note);
      return {
        code,
        stdout: `${options.json ? JSON.stringify({ ...release, dryRun: options.dryRun, actions, summary, ...(note ? { note } : {}), ...(error ? { error } : {}) }) : lines.join("\n")}\n`,
        stderr: error && !options.json ? `${error}\n` : "",
      };
    }
    const actions = plan.map(({ agent, name, target, action }) => ({ agent, skill: name, target, action }));
    if (options.json) return { code: 0, stdout: `${JSON.stringify({ ...release, dryRun: options.dryRun, actions })}\n`, stderr: "" };
    const lines = actions.map(item => `${options.dryRun ? "would " : ""}${item.action}: ${item.agent}/${item.skill} -> ${item.target}`);
    const first = skills.find(entry => entry.name === actions[0]?.skill);
    if (!options.dryRun && typeof first?.example === "string" && first.example)
      lines.push("", `Example prompt for ${first.name} in your agent`, first.example);
    return { code: 0, stdout: `${lines.join("\n")}\n`, stderr: "" };
  } catch (error) {
    const code = error instanceof CliError ? error.code : 1;
    const message = error instanceof Error ? error.message : String(error);
    return { code, stdout: "", stderr: args.includes("--json")
      ? `${JSON.stringify({ error: message, code })}\n` : `${message}\n` };
  }
}

const invokedPath = process.argv[1];
if (invokedPath && existsSync(invokedPath) && realpathSync(invokedPath) === realpathSync(fileURLToPath(import.meta.url))) {
  const result = runCLI(process.argv.slice(2));
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(process.argv.slice(2).includes("--json") ? result.stderr : `astack: ${result.stderr}`);
  process.exitCode = result.code;
}
