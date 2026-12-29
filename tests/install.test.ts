import "./clean-env";
import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { parseArguments, runCLI, snapshot, treeHash } from "../src/cli";

const temps: string[] = [];
function fixture() {
  const root = realpathSync(mkdtempSync(resolve(tmpdir(), "astack-installer-")));
  temps.push(root);
  const pkg = resolve(root, "package");
  const project = resolve(root, "project");
  const home = resolve(root, "test-home");
  for (const path of [pkg, project, home]) mkdirSync(path);
  writeFileSync(resolve(pkg, "package.json"), JSON.stringify({ name: "astack-skills", version: "0.2.0", type: "module" }));
  writeFileSync(resolve(pkg, "catalog.json"), JSON.stringify({ skills: [
    { name: "astack", summary: "Own a task through delivery" },
    { name: "ship", summary: "Complete the selected release" },
  ] }));
  for (const name of ["astack", "ship"]) {
    const skill = resolve(pkg, "skills", name);
    for (const folder of ["references", "assets", "scripts", "agents"]) mkdirSync(resolve(skill, folder), { recursive: true });
    writeFileSync(resolve(skill, "SKILL.md"), `---\nname: ${name}\ndescription: A synthetic skill for installer behavior\n---\nRead [details](references/details.md).\n`);
    writeFileSync(resolve(skill, "references/details.md"), "Keep the complete skill together.\n");
    writeFileSync(resolve(skill, "agents/openai.yaml"), 'interface:\n  display_name: "Fixture"\n');
    writeFileSync(resolve(skill, "assets/pixel.bin"), Buffer.from([0, 255, 1, 128]));
    writeFileSync(resolve(skill, "scripts/example.sh"), "#!/bin/sh\nexit 0\n");
    chmodSync(resolve(skill, "scripts/example.sh"), 0o755);
  }
  return { root, pkg, project, home, runtime: { packageRoot: pkg, cwd: project, home } };
}
async function compiledCLI(f: ReturnType<typeof fixture>): Promise<string> {
  const outdir = resolve(f.pkg, "dist");
  const result = await Bun.build({ entrypoints: [resolve(import.meta.dir, "../src/cli.ts")], outdir, target: "node", format: "esm", naming: "astack.mjs" });
  expect(result.success).toBe(true);
  return resolve(outdir, "astack.mjs");
}
function originalSkills(f: ReturnType<typeof fixture>): string {
  const parent = resolve(f.project, ".claude/skills");
  for (const name of ["astack", "ship"]) {
    mkdirSync(resolve(parent, name), { recursive: true });
    writeFileSync(resolve(parent, name, "SKILL.md"), `Original ${name}\n`);
  }
  return parent;
}
function newRelease(f: ReturnType<typeof fixture>, names = ["ship"]): void {
  writeFileSync(resolve(f.pkg, "package.json"), JSON.stringify({ name: "astack-skills", version: "0.3.0", type: "module" }));
  for (const name of names) writeFileSync(resolve(f.pkg, "skills", name, "SKILL.md"), `New ${name}\n`);
}
const priorTime = "2001-01-01T00:00:00.000Z";
function receiptState(path: string) {
  const { ino, mtimeMs } = statSync(path);
  return { ino, mtimeMs, contents: readFileSync(path, "utf8") };
}
function markReceipt(path: string) {
  // Make even a same-millisecond rewrite visible, including changes to formatting.
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), time: priorTime }));
  return receiptState(path);
}
function failurePreload(f: ReturnType<typeof fixture>, beforeFailure = ""): string {
  const path = resolve(f.root, "synthetic-failure.mjs");
  writeFileSync(path, `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const rename = fs.renameSync;
fs.renameSync = function(source, destination) {
  if (String(source).includes(".astack-stage-ship-") && String(destination) === ${JSON.stringify(resolve(f.project, ".claude/skills/ship"))}) {
    ${beforeFailure}
    throw Object.assign(new Error("Synthetic rename failure"), { code: "EIO" });
  }
  return rename.call(this, source, destination);
};
syncBuiltinESMExports();
`);
  return path;
}
afterEach(() => { while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true }); });

test("no arguments show help without installing anything", () => {
  const f = fixture();
  const result = runCLI([], f.runtime);
  expect(result.code).toBe(0);
  expect(result.stdout).toContain("npx astack-skills@latest install --agent");
  expect(readdirSync(f.project)).toEqual([]);
  expect(readdirSync(f.home)).toEqual([]);
});
test("advice names a command that works without astack on the PATH", () => {
  const f = fixture();
  for (const args of [["instal"], ["install", "--agent", "claude", "--skill", "nope"], ["install", "--agent", "claude", "--skill", "Not a name"], ["install"]]) {
    const { code, stderr } = runCLI(args, f.runtime);
    expect({ args, code }).toEqual({ args, code: 2 });
    expect(stderr).toContain("npx astack-skills@latest ");
  }
});
test("list is read-only and exposes the packaged skill catalogue", () => {
  const f = fixture();
  const result = runCLI(["list", "--json"], f.runtime);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout).skills.map((entry: any) => entry.name)).toEqual(["astack", "ship"]);
  expect(readdirSync(f.project)).toEqual([]);
});
test("installation requires an explicit agent selection", () => {
  const f = fixture();
  const result = runCLI(["install"], f.runtime);
  expect(result.code).toBe(2);
  expect(readdirSync(f.project)).toEqual([]);
});
test("selected skills copy complete resources to both project agents", () => {
  const f = fixture();
  const result = runCLI(["install", "--agent", "all", "--skill", "ship", "--json"], f.runtime);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout).actions).toHaveLength(2);
  for (const agentDir of [".claude", ".agents"]) {
    const destination = resolve(f.project, agentDir, "skills/ship");
    expect(readFileSync(resolve(destination, "references/details.md"), "utf8")).toContain("complete skill");
    expect(readFileSync(resolve(destination, "assets/pixel.bin"))).toEqual(Buffer.from([0, 255, 1, 128]));
    expect(statSync(resolve(destination, "scripts/example.sh")).mode & 0o111).toBe(0o111);
    expect(existsSync(resolve(f.project, agentDir, "skills/astack"))).toBe(false);
  }
  expect(readdirSync(f.home)).toEqual([]);
});
test("dry-run has no destination or parent-directory side effects", () => {
  const f = fixture();
  const result = runCLI(["install", "--agent", "all", "--scope", "global", "--dry-run", "--json"], f.runtime);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout).dryRun).toBe(true);
  expect(JSON.parse(result.stdout).actions).toHaveLength(4);
  expect(readdirSync(f.home)).toEqual([]);
  expect(readdirSync(f.project)).toEqual([]);
});
test("global scope uses the supplied test home and leaves the project untouched", () => {
  const f = fixture();
  const result = runCLI(["install", "--agent", "codex", "--scope", "global", "--skill", "ship"], f.runtime);
  expect(result.code).toBe(0);
  expect(existsSync(resolve(f.home, ".agents/skills/ship/SKILL.md"))).toBe(true);
  expect(readdirSync(f.project)).toEqual([]);
});
test("an identical installed skill is skipped rather than rewritten", () => {
  const f = fixture();
  const args = ["install", "--agent", "claude", "--skill", "ship", "--json"];
  expect(runCLI(args, f.runtime).code).toBe(0);
  const file = resolve(f.project, ".claude/skills/ship/SKILL.md");
  const inode = statSync(file).ino;
  const path = resolve(f.project, ".claude/skills/.astack-receipt.json");
  const before = markReceipt(path);
  const result = runCLI(args, f.runtime);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout).actions[0].action).toBe("skip");
  expect(statSync(file).ino).toBe(inode);
  expect(receiptState(path)).toEqual(before);
});
test("conflicts are found before another selected skill is installed", () => {
  const f = fixture();
  const target = resolve(f.project, ".claude/skills/ship");
  mkdirSync(target, { recursive: true });
  writeFileSync(resolve(target, "SKILL.md"), "User-owned work\n");
  const result = runCLI(["install", "--agent", "claude"], f.runtime);
  expect(result.code).toBe(1);
  expect(existsSync(resolve(f.project, ".claude/skills/astack"))).toBe(false);
  expect(readFileSync(resolve(target, "SKILL.md"), "utf8")).toBe("User-owned work\n");
});
test("force repairs a partial selected skill and preserves unrelated files", () => {
  const f = fixture();
  const target = resolve(f.project, ".claude/skills/ship");
  const unrelated = resolve(f.project, ".claude/skills/another-skill");
  mkdirSync(target, { recursive: true });
  mkdirSync(unrelated);
  writeFileSync(resolve(target, "stale.md"), "Old partial install\n");
  writeFileSync(resolve(unrelated, "SKILL.md"), "Keep this\n");
  writeFileSync(resolve(f.project, "AGENTS.md"), "User instructions\n");
  const result = runCLI(["install", "--agent", "claude", "--skill", "ship", "--force"], f.runtime);
  expect(result.code).toBe(0);
  expect(existsSync(resolve(target, "stale.md"))).toBe(false);
  expect(existsSync(resolve(target, "references/details.md"))).toBe(true);
  expect(readFileSync(resolve(unrelated, "SKILL.md"), "utf8")).toBe("Keep this\n");
  expect(readFileSync(resolve(f.project, "AGENTS.md"), "utf8")).toBe("User instructions\n");
  expect(readdirSync(resolve(f.project, ".claude/skills")).sort()).toEqual([".astack-receipt.json", "another-skill", "ship"]);
});
test("force still refuses a symlinked destination parent", () => {
  const f = fixture();
  const outside = resolve(f.root, "outside");
  mkdirSync(outside);
  symlinkSync(outside, resolve(f.project, ".agents"));
  const result = runCLI(["install", "--agent", "codex", "--force"], f.runtime);
  expect(result.code).toBe(1);
  expect(readdirSync(outside)).toEqual([]);
});
test("force refuses a dangling destination symlink without creating its target", () => {
  const f = fixture();
  const parent = resolve(f.project, ".claude/skills");
  mkdirSync(parent, { recursive: true });
  const outside = resolve(f.root, "outside-missing");
  symlinkSync(outside, resolve(parent, "ship"));
  const result = runCLI(["install", "--agent", "claude", "--skill", "ship", "--force"], f.runtime);
  expect(result.code).toBe(1);
  expect(existsSync(outside)).toBe(false);
});
test("skill traversal and unknown names do not create destinations", () => {
  const f = fixture();
  expect(runCLI(["install", "--agent", "claude", "--skill", "../../escaped"], f.runtime).code).toBe(2);
  expect(runCLI(["install", "--agent", "claude", "--skill", "missing"], f.runtime).code).toBe(2);
  expect(readdirSync(f.project)).toEqual([]);
  expect(existsSync(resolve(f.root, "escaped"))).toBe(false);
});
test("a package resource symlink is refused before any copy", () => {
  const f = fixture();
  const outside = resolve(f.root, "outside.md");
  writeFileSync(outside, "Synthetic private fixture\n");
  symlinkSync(outside, resolve(f.pkg, "skills/ship/references/external.md"));
  const result = runCLI(["install", "--agent", "claude"], f.runtime);
  expect(result.code).toBe(1);
  expect(readdirSync(f.project)).toEqual([]);
  expect(result.stderr).not.toContain("Synthetic private fixture");
});
test("missing packaged skill source does not create an installation", () => {
  const f = fixture();
  rmSync(resolve(f.pkg, "skills/ship/SKILL.md"));
  const result = runCLI(["install", "--agent", "claude"], f.runtime);
  expect(result.code).toBe(1);
  expect(readdirSync(f.project)).toEqual([]);
});
test("npm bin symlinks resolve the package with and without preserved main symlinks", async () => {
  const f = fixture();
  const cli = await compiledCLI(f);
  const bin = resolve(f.project, "node_modules/.bin");
  mkdirSync(bin, { recursive: true });
  symlinkSync(cli, resolve(bin, "astack"));
  symlinkSync(cli, resolve(bin, "astack.mjs"));
  for (const args of [[resolve(bin, "astack")], ["--preserve-symlinks-main", resolve(bin, "astack.mjs")]]) {
    const command = Bun.spawnSync(["node", ...args, "list", "--json"], { cwd: f.project });
    expect(command.exitCode).toBe(0);
    expect(JSON.parse(command.stdout.toString()).skills.map((entry: any) => entry.name)).toEqual(["astack", "ship"]);
  }
  expect(existsSync(resolve(f.project, ".claude"))).toBe(false);
});
test("a later force-install failure restores every original selected directory", async () => {
  const f = fixture();
  const cli = await compiledCLI(f);
  const parent = originalSkills(f);
  const preload = failurePreload(f);
  const command = Bun.spawnSync(["node", "--import", preload, cli, "install", "--agent", "claude", "--force"], { cwd: f.project });
  expect(command.exitCode).toBe(1);
  expect(command.stderr.toString()).toContain("Synthetic rename failure");
  expect(command.stderr.toString()).not.toContain("Rollback incomplete");
  for (const name of ["astack", "ship"]) expect(readFileSync(resolve(parent, name, "SKILL.md"), "utf8")).toBe(`Original ${name}\n`);
  expect(readdirSync(parent).sort()).toEqual(["astack", "ship"]);
});
test("rollback refuses a changed parent and preserves files beyond its symlink", async () => {
  const f = fixture();
  const cli = await compiledCLI(f);
  const parent = originalSkills(f);
  const held = resolve(f.root, "held-original-parent");
  const outside = resolve(f.root, "outside");
  mkdirSync(resolve(outside, "astack"), { recursive: true });
  writeFileSync(resolve(outside, "astack/keep.txt"), "Keep synthetic outside data\n");
  const preload = failurePreload(f, `rename(${JSON.stringify(parent)}, ${JSON.stringify(held)});
    fs.symlinkSync(${JSON.stringify(outside)}, ${JSON.stringify(parent)});`);
  const command = Bun.spawnSync(["node", "--import", preload, cli, "install", "--agent", "claude", "--force"], { cwd: f.project });
  expect(command.exitCode).toBe(1);
  expect(command.stderr.toString()).toContain("Rollback incomplete");
  expect(command.stderr.toString()).toContain("Refusing symlinked destination");
  expect(readFileSync(resolve(outside, "astack/keep.txt"), "utf8")).toBe("Keep synthetic outside data\n");
  expect(readdirSync(outside)).toEqual(["astack"]);
  for (const name of ["astack", "ship"]) {
    const backup = readdirSync(held).find(entry => entry.startsWith(`.astack-backup-${name}-`));
    expect(backup).toBeDefined();
    expect(readFileSync(resolve(held, backup!, "SKILL.md"), "utf8")).toBe(`Original ${name}\n`);
  }
});
test("rollback preserves a committed target replaced concurrently by another owner", async () => {
  const f = fixture();
  const cli = await compiledCLI(f);
  const parent = originalSkills(f);
  const target = resolve(parent, "astack");
  const held = resolve(f.root, "held-installed-skill");
  const preload = failurePreload(f, `rename(${JSON.stringify(target)}, ${JSON.stringify(held)});
    fs.mkdirSync(${JSON.stringify(target)});
    fs.writeFileSync(${JSON.stringify(resolve(target, "keep.txt"))}, "New owner data\\n");`);
  const command = Bun.spawnSync(["node", "--import", preload, cli, "install", "--agent", "claude", "--force"], { cwd: f.project });
  expect(command.exitCode).toBe(1);
  expect(command.stderr.toString()).toContain("Rollback incomplete");
  expect(readFileSync(resolve(target, "keep.txt"), "utf8")).toBe("New owner data\n");
  expect(readFileSync(resolve(parent, "ship/SKILL.md"), "utf8")).toBe("Original ship\n");
  const backup = readdirSync(parent).find(entry => entry.startsWith(".astack-backup-astack-"));
  expect(backup).toBeDefined();
  expect(readFileSync(resolve(parent, backup!, "SKILL.md"), "utf8")).toBe("Original astack\n");
});
test("malformed catalogues fail before any installation side effects", () => {
  const f = fixture();
  const badCatalogues = [null, [], {}, { skills: [] }, { skills: [null] }, { skills: [[]] },
    { skills: [{ name: "../escape", summary: "Invalid path" }] },
    { skills: [{ name: "ship", summary: null }] },
    { skills: [{ name: "ship", summary: "One" }, { name: "ship", summary: "Two" }] }];
  for (const catalogue of badCatalogues) {
    writeFileSync(resolve(f.pkg, "catalog.json"), JSON.stringify(catalogue));
    for (const args of [["list", "--json"], ["install", "--agent", "all", "--force"]]) {
      const result = runCLI(args, f.runtime);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("Invalid package catalogue");
    }
    expect(readdirSync(f.project)).toEqual([]);
    expect(readdirSync(f.home)).toEqual([]);
  }
});
test("malformed package metadata fails before any installation side effects", () => {
  const f = fixture();
  for (const metadata of [null, [], {}, { name: "astack-skills", version: null }, { name: "astack-skills", version: "broken" }]) {
    writeFileSync(resolve(f.pkg, "package.json"), JSON.stringify(metadata));
    const result = runCLI(["install", "--agent", "all", "--force"], f.runtime);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Invalid package metadata");
    expect(readdirSync(f.project)).toEqual([]);
    expect(readdirSync(f.home)).toEqual([]);
  }
});
test("a regular file blocking the destination is preserved", () => {
  const f = fixture();
  writeFileSync(resolve(f.project, ".claude"), "not a directory\n");
  const blocked = runCLI(["install", "--agent", "claude", "--skill", "ship", "--force"], f.runtime);
  expect(blocked.code).toBe(1);
  expect(blocked.stderr).toContain("not a directory");
  expect(readFileSync(resolve(f.project, ".claude"), "utf8")).toBe("not a directory\n");
  const target = resolve(f.project, ".agents/skills/ship");
  mkdirSync(resolve(f.project, ".agents/skills"), { recursive: true });
  writeFileSync(target, "user file\n");
  const file = runCLI(["install", "--agent", "codex", "--skill", "ship", "--force"], f.runtime);
  expect(file.code).toBe(1);
  expect(readFileSync(target, "utf8")).toBe("user file\n");
  expect(existsSync(resolve(f.project, ".agents/skills/astack"))).toBe(false);
});
test("a symlinked package skill tree is refused before any copy", () => {
  const f = fixture();
  const outside = resolve(f.root, "outside-skills");
  mkdirSync(resolve(outside, "ship"), { recursive: true });
  writeFileSync(resolve(outside, "ship/SKILL.md"), "pwn\n");
  rmSync(resolve(f.pkg, "skills"), { recursive: true });
  symlinkSync(outside, resolve(f.pkg, "skills"));
  const result = runCLI(["install", "--agent", "all", "--force"], f.runtime);
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("escapes its installation");
  expect(readdirSync(f.project)).toEqual([]);
  expect(readdirSync(f.home)).toEqual([]);
  expect(readFileSync(resolve(outside, "ship/SKILL.md"), "utf8")).toBe("pwn\n");
});
test("a symlinked skill directory is refused before any copy", () => {
  const f = fixture();
  const outside = resolve(f.root, "outside-ship");
  mkdirSync(outside);
  writeFileSync(resolve(outside, "SKILL.md"), "pwn\n");
  rmSync(resolve(f.pkg, "skills/ship"), { recursive: true });
  symlinkSync(outside, resolve(f.pkg, "skills/ship"));
  const result = runCLI(["install", "--agent", "claude", "--skill", "ship"], f.runtime);
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("escapes its installation");
  expect(readdirSync(f.project)).toEqual([]);
  expect(readFileSync(resolve(outside, "SKILL.md"), "utf8")).toBe("pwn\n");
});
test("a symlinked skills directory is not a writable destination", () => {
  const f = fixture();
  const outside = resolve(f.root, "outside-dest");
  mkdirSync(outside);
  mkdirSync(resolve(f.project, ".claude"));
  symlinkSync(outside, resolve(f.project, ".claude/skills"));
  const result = runCLI(["install", "--agent", "claude", "--force"], f.runtime);
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("Refusing symlinked destination");
  expect(readdirSync(outside)).toEqual([]);
});
test("dry-run stops on a differing folder and previews a replacement only with --force", () => {
  const f = fixture();
  const target = resolve(f.project, ".claude/skills/ship");
  mkdirSync(target, { recursive: true });
  writeFileSync(resolve(target, "SKILL.md"), "edited\n");
  const blocked = runCLI(["install", "--agent", "claude", "--dry-run", "--json"], f.runtime);
  expect(blocked.code).toBe(1);
  expect(blocked.stderr).toContain("Nothing changed");
  expect(existsSync(resolve(f.project, ".claude/skills/astack"))).toBe(false);
  const preview = runCLI(["install", "--agent", "claude", "--dry-run", "--force", "--json"], f.runtime);
  expect(preview.code).toBe(0);
  const actions = JSON.parse(preview.stdout).actions;
  expect(actions.find((item: { skill: string }) => item.skill === "ship").action).toBe("replace");
  expect(actions.find((item: { skill: string }) => item.skill === "astack").action).toBe("install");
  expect(readFileSync(resolve(target, "SKILL.md"), "utf8")).toBe("edited\n");
  expect(existsSync(resolve(f.project, ".claude/skills/astack"))).toBe(false);
});
test("list and version stay read-only", () => {
  const f = fixture();
  expect(runCLI(["list", "--skill", "ship"], f.runtime).code).toBe(2);
  expect(runCLI(["list", "--scope", "global"], f.runtime).stderr).toContain("accepts only --json");
  expect(runCLI(["--version"], f.runtime)).toEqual({ code: 0, stdout: "0.2.0\n", stderr: "" });
  expect(runCLI(["install", "--agent", "claude", "--skill", "ship,"], f.runtime).code).toBe(2);
  expect(runCLI(["explode"], f.runtime).code).toBe(2);
  expect(readdirSync(f.project)).toEqual([]);
  expect(readdirSync(f.home)).toEqual([]);
});
test("a script that lost its executable bit is a conflict, not a skip", () => {
  const f = fixture();
  const args = ["install", "--agent", "claude", "--skill", "ship", "--json"];
  expect(runCLI(args, f.runtime).code).toBe(0);
  const script = resolve(f.project, ".claude/skills/ship/scripts/example.sh");
  chmodSync(script, 0o644);
  const again = runCLI(args, f.runtime);
  expect(again.code).toBe(1);
  expect(again.stderr).toContain("Existing skill differs");
  expect(statSync(script).mode & 0o777).toBe(0o644);
});
test("repeated and equals-style selectors are normalized", () => {
  const result = parseArguments(["install", "--agent=claude", "--agent", "all", "--skill=ship", "--skill", "ship,astack"]);
  expect(result.agents).toEqual(["claude", "codex"]);
  expect(result.skills).toEqual(["ship", "astack"]);
});
test("selected installs write and merge a receipt outside the copied skills", () => {
  const f = fixture();
  const parent = resolve(f.project, ".claude/skills");
  const path = resolve(parent, ".astack-receipt.json");
  expect(runCLI(["install", "--agent", "claude", "--skill", "ship"], f.runtime).code).toBe(0);
  const first = JSON.parse(readFileSync(path, "utf8"));
  expect(first).toMatchObject({ package: "astack-skills", version: "0.2.0", selection: ["ship"] });
  expect(new Date(first.time).toISOString()).toBe(first.time);
  expect(first.skills.ship).toMatch(/^[a-f0-9]{64}$/);
  expect(existsSync(resolve(parent, "ship/.astack-receipt.json"))).toBe(false);
  writeFileSync(resolve(parent, "ship/local.md"), "Keep this edit\n");
  newRelease(f, ["astack", "ship"]);
  expect(runCLI(["install", "--agent", "claude", "--skill", "astack"], f.runtime).code).toBe(0);
  const merged = JSON.parse(readFileSync(path, "utf8"));
  expect(merged).toMatchObject({ version: "0.3.0", selection: ["astack"], skills: { ship: first.skills.ship } });
  expect(merged.skills.astack).toMatch(/^[a-f0-9]{64}$/);
  expect(readFileSync(resolve(parent, "ship/local.md"), "utf8")).toBe("Keep this edit\n");
  expect(readdirSync(parent).sort()).toEqual([".astack-receipt.json", "astack", "ship"]);
});
test("install and update refuse a symlinked receipt before changing skills", () => {
  const f = fixture();
  const parent = resolve(f.project, ".claude/skills");
  mkdirSync(parent, { recursive: true });
  const outside = resolve(f.root, "outside-receipt.json");
  symlinkSync(outside, resolve(parent, ".astack-receipt.json"));
  for (const command of ["install", "update"]) {
    const result = runCLI([command, "--agent", "claude", "--force"], f.runtime);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Refusing symlinked receipt");
  }
  expect(existsSync(outside)).toBe(false);
  expect(readdirSync(parent)).toEqual([".astack-receipt.json"]);
});
test("a receipt rename failure rolls back the skills and earlier receipt writes", async () => {
  const f = fixture();
  const cli = await compiledCLI(f);
  const preload = resolve(f.root, "receipt-failure.mjs");
  writeFileSync(preload, `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const rename = fs.renameSync;
fs.renameSync = function(source, destination) {
  if (destination === ${JSON.stringify(resolve(f.project, ".agents/skills/.astack-receipt.json"))})
    throw new Error("Synthetic receipt rename failure");
  return rename.call(this, source, destination);
};
syncBuiltinESMExports();
`);
  const command = Bun.spawnSync(["node", "--import", preload, cli, "install", "--agent", "all"], { cwd: f.project });
  expect(command.exitCode).toBe(1);
  expect(command.stderr.toString()).toContain("Synthetic receipt rename failure");
  expect(readdirSync(f.project)).toEqual([]);
});
test("update replaces a pristine old copy and leaves unselected skills available", () => {
  const f = fixture();
  const parent = resolve(f.project, ".claude/skills");
  expect(runCLI(["install", "--agent", "claude", "--skill", "ship"], f.runtime).code).toBe(0);
  const path = resolve(parent, ".astack-receipt.json");
  const first = JSON.parse(readFileSync(path, "utf8"));
  newRelease(f);
  const status = runCLI(["status", "--agent", "claude", "--skill", "ship", "--json"], f.runtime);
  expect(JSON.parse(status.stdout).installations[0].status).toBe("upgrade");
  const result = runCLI(["update", "--agent", "claude", "--json"], f.runtime);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout).actions).toMatchObject([
    { skill: "astack", status: "available", action: "skip" },
    { skill: "ship", status: "upgrade", action: "replace" },
  ]);
  expect(readFileSync(resolve(parent, "ship/SKILL.md"), "utf8")).toBe("New ship\n");
  const updated = JSON.parse(readFileSync(path, "utf8"));
  expect(updated).toMatchObject({ version: "0.3.0", selection: ["ship"] });
  expect(updated.skills.ship).not.toBe(first.skills.ship);
  const again = runCLI(["update", "--agent", "claude"], f.runtime);
  expect(again.stdout).toContain("current: claude/ship");
  expect(again.stdout).toContain("Update: 0 install, 0 replace");
});
test("update preserves a modified copy until forced and still upgrades pristine skills", () => {
  const f = fixture();
  const parent = resolve(f.project, ".claude/skills");
  expect(runCLI(["install", "--agent", "claude"], f.runtime).code).toBe(0);
  const path = resolve(parent, "ship/scripts/example.sh");
  chmodSync(path, 0o644);
  newRelease(f, ["astack", "ship"]);
  const result = runCLI(["update", "--agent", "claude"], f.runtime);
  expect(result.code).toBe(1);
  expect(result.stdout).toContain("modified: claude/ship");
  expect(result.stderr).toContain("--force");
  expect(statSync(path).mode & 0o777).toBe(0o644);
  expect(readFileSync(resolve(parent, "astack/SKILL.md"), "utf8")).toBe("New astack\n");
  const status = runCLI(["status", "--agent", "claude", "--skill", "ship", "--json"], f.runtime);
  expect(JSON.parse(status.stdout).installations[0].status).toBe("modified");
  const forced = runCLI(["update", "--agent", "claude", "--force", "--json"], f.runtime);
  expect(forced.code).toBe(0);
  expect(JSON.parse(forced.stdout).actions[1]).toMatchObject({ status: "modified", action: "replace" });
  expect(readFileSync(resolve(parent, "ship/SKILL.md"), "utf8")).toBe("New ship\n");
  expect(statSync(path).mode & 0o777).toBe(0o755);
});
test("update treats differing copies without a receipt as modified", () => {
  const f = fixture();
  const parent = originalSkills(f);
  const result = runCLI(["update", "--agent", "claude", "--json"], f.runtime);
  expect(result.code).toBe(1);
  expect(JSON.parse(result.stdout).actions.map((item: any) => item.status)).toEqual(["modified", "modified"]);
  expect(readdirSync(parent).sort()).toEqual(["astack", "ship"]);
});
test("update adds new skills to a full install from before receipts, and only to a full one", () => {
  for (const full of [true, false]) {
    const f = fixture();
    const parent = originalSkills(f);
    const catalogue = JSON.parse(readFileSync(resolve(f.pkg, "catalog.json"), "utf8"));
    catalogue.skills.push({ name: "new-skill", summary: "A skill added to the package" });
    writeFileSync(resolve(f.pkg, "catalog.json"), JSON.stringify(catalogue));
    mkdirSync(resolve(f.pkg, "skills/new-skill"));
    newRelease(f, ["new-skill"]);
    // Every skill is in an earlier release by now, the new one too.
    const folders = { astack: resolve(parent, "astack"), ship: resolve(parent, "ship"), "new-skill": resolve(f.pkg, "skills/new-skill") };
    const skills = Object.fromEntries(Object.entries(folders).map(([name, folder]) => [name, [treeHash(snapshot(folder))]]));
    writeFileSync(resolve(f.pkg, "release-history.json"), JSON.stringify({ skills }));
    if (!full) rmSync(folders.ship, { recursive: true });
    const result = runCLI(["update", "--agent", "claude", "--json"], f.runtime);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).actions.map((item: any) => [item.skill, item.action]))
      .toEqual(full ? [["astack", "replace"], ["ship", "replace"], ["new-skill", "install"]] : [["astack", "replace"], ["ship", "skip"], ["new-skill", "skip"]]);
    expect(JSON.parse(readFileSync(resolve(parent, ".astack-receipt.json"), "utf8")).selection).toEqual(full ? "all" : ["astack"]);
  }
});
test("update keeps a pre-receipt copy that matches no published release", () => {
  const f = fixture();
  const parent = originalSkills(f);
  writeFileSync(resolve(f.pkg, "release-history.json"), JSON.stringify({ skills: { astack: ["0".repeat(64)] } }));
  const result = runCLI(["update", "--agent", "claude", "--json"], f.runtime);
  expect(result.code).toBe(1);
  expect(JSON.parse(result.stdout).actions.map((item: any) => item.status)).toEqual(["modified", "modified"]);
  expect(readFileSync(resolve(parent, "astack/SKILL.md"), "utf8")).toBe("Original astack\n");
});
test("an older package leaves copies from a later release alone until forced", () => {
  const f = fixture();
  const parent = resolve(f.project, ".claude/skills");
  newRelease(f);
  expect(runCLI(["install", "--agent", "claude"], f.runtime).code).toBe(0);
  rmSync(resolve(parent, "astack"), { recursive: true });
  writeFileSync(resolve(f.pkg, "package.json"), JSON.stringify({ name: "astack-skills", version: "0.2.9", type: "module" }));
  writeFileSync(resolve(f.pkg, "skills/ship/SKILL.md"), "Older ship\n");
  expect(JSON.parse(runCLI(["status", "--agent", "claude", "--json"], f.runtime).stdout).installations.map((item: any) => item.status)).toEqual(["missing", "newer"]);
  const result = runCLI(["update", "--agent", "claude"], f.runtime);
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("a later release than 0.2.9");
  expect(readFileSync(resolve(parent, "ship/SKILL.md"), "utf8")).toBe("New ship\n");
  // Adding the missing skill must not make the receipt call the newer one an upgrade next time.
  expect(existsSync(resolve(parent, "astack/SKILL.md"))).toBe(true);
  expect(runCLI(["update", "--agent", "claude"], f.runtime).code).toBe(1);
  expect(runCLI(["install", "--agent", "claude"], f.runtime).code).toBe(1);
  expect(runCLI(["update", "--agent", "claude", "--force"], f.runtime).code).toBe(0);
  expect(readFileSync(resolve(parent, "ship/SKILL.md"), "utf8")).toBe("Older ship\n");
  expect(JSON.parse(readFileSync(resolve(parent, ".astack-receipt.json"), "utf8")).version).toBe("0.2.9");
});
test("a blocked rollback and repeated installs preserve mixed receipts across agents", () => {
  const f = fixture();
  const run = (...args: string[]) => runCLI([...args, "--agent", "all,cursor", "--scope", "project", "--json"], f.runtime);
  const paths = [".claude", ".agents", ".cursor"].map(agent => resolve(f.project, agent, "skills/.astack-receipt.json"));
  const ship = resolve(f.pkg, "skills/ship/SKILL.md");
  const olderShip = readFileSync(ship, "utf8");
  newRelease(f);
  expect(run("install", "--skill", "ship,astack").code).toBe(0);
  const initial = paths.map(markReceipt);

  writeFileSync(resolve(f.pkg, "package.json"), JSON.stringify({ name: "astack-skills", version: "0.2.0" }));
  writeFileSync(ship, olderShip);
  const blocked = run("update");
  expect(blocked.code).toBe(1);
  expect(JSON.parse(blocked.stdout).summary).toEqual({ install: 0, replace: 0, skip: 6, blocked: 3 });
  expect(paths.map(receiptState)).toEqual(initial);

  const rollback = run("update", "--force");
  expect(rollback.code).toBe(0);
  expect(JSON.parse(rollback.stdout).summary).toEqual({ install: 0, replace: 3, skip: 3, blocked: 0 });
  for (const path of paths) {
    const receipt = JSON.parse(readFileSync(path, "utf8"));
    expect(receipt.time).not.toBe(priorTime);
    expect(receipt).toMatchObject({ version: "0.3.0", versions: { ship: "0.2.0", astack: "0.3.0" } });
    expect(readFileSync(resolve(dirname(path), "ship/SKILL.md"), "utf8")).toBe(olderShip);
  }
  const mixed = paths.map(markReceipt);
  for (const args of [["install", "--skill", "ship,astack"], ["install", "--skill", "astack,ship"], ["update"], ["update", "--force"]]) {
    expect(run(...args).code).toBe(0);
    expect(paths.map(receiptState)).toEqual(mixed);
  }
});
test("a repair refreshes only the affected agent's receipt even when the recorded hash is unchanged", () => {
  const f = fixture();
  expect(runCLI(["install", "--agent", "all"], f.runtime).code).toBe(0);
  const claude = resolve(f.project, ".claude/skills/.astack-receipt.json");
  const codex = resolve(f.project, ".agents/skills/.astack-receipt.json");
  const before = markReceipt(claude);
  const untouched = markReceipt(codex);
  const file = resolve(f.project, ".claude/skills/ship/SKILL.md");
  writeFileSync(file, "Local edits\n");
  expect(runCLI(["update", "--force", "--agent", "all"], f.runtime).code).toBe(0);
  expect(readFileSync(file, "utf8")).toBe(readFileSync(resolve(f.pkg, "skills/ship/SKILL.md"), "utf8"));
  const repaired = JSON.parse(readFileSync(claude, "utf8"));
  expect(repaired.time).not.toBe(priorTime);
  expect(repaired.skills).toEqual(JSON.parse(before.contents).skills);
  expect(receiptState(codex)).toEqual(untouched);
});
test("matching folders still record a new release or a change to the full selection", () => {
  const f = fixture();
  const run = (...args: string[]) => runCLI([...args, "--agent", "claude", "--json"], f.runtime);
  const path = resolve(f.project, ".claude/skills/.astack-receipt.json");
  expect(run("install", "--skill", "ship,astack").code).toBe(0);
  markReceipt(path);
  newRelease(f, []);
  expect(JSON.parse(run("update").stdout).summary.skip).toBe(2);
  const upgraded = JSON.parse(readFileSync(path, "utf8"));
  expect(upgraded.time).not.toBe(priorTime);
  expect(upgraded.version).toBe("0.3.0");
  markReceipt(path);
  expect(run("install").code).toBe(0);
  const full = JSON.parse(readFileSync(path, "utf8"));
  expect(full.time).not.toBe(priorTime);
  expect(full.selection).toBe("all");
});
test("an older release with identical bytes cannot lower the recorded skill version", () => {
  const f = fixture();
  const parent = resolve(f.project, ".claude/skills");
  const setVersion = (version: string) => writeFileSync(resolve(f.pkg, "package.json"), JSON.stringify({ name: "astack-skills", version }));
  const update = () => runCLI(["update", "--agent", "claude", "--json"], f.runtime);
  newRelease(f);
  expect(runCLI(["install", "--agent", "claude", "--skill", "ship"], f.runtime).code).toBe(0);

  setVersion("0.1.0");
  const identical = update();
  expect(identical.code).toBe(0);
  expect(JSON.parse(identical.stdout).actions).toContainEqual(expect.objectContaining({ skill: "ship", status: "current", action: "skip" }));
  const receipt = JSON.parse(readFileSync(resolve(parent, ".astack-receipt.json"), "utf8"));

  setVersion("0.2.0");
  writeFileSync(resolve(f.pkg, "skills/ship/SKILL.md"), "Intermediate ship\n");
  const different = update();
  expect(different.code).toBe(1);
  expect(JSON.parse(different.stdout).actions).toContainEqual(expect.objectContaining({ skill: "ship", status: "newer", action: "skip" }));
  expect(readFileSync(resolve(parent, "ship/SKILL.md"), "utf8")).toBe("New ship\n");
  expect(receipt.version).toBe("0.3.0");
});
test("a selected install from an older package cannot make update downgrade another skill", () => {
  const f = fixture();
  const parent = resolve(f.project, ".claude/skills");
  const setVersion = (version: string) => writeFileSync(resolve(f.pkg, "package.json"), JSON.stringify({ name: "astack-skills", version }));
  newRelease(f);
  expect(runCLI(["install", "--agent", "claude", "--skill", "ship"], f.runtime).code).toBe(0);
  setVersion("0.2.0");
  writeFileSync(resolve(f.pkg, "skills/ship/SKILL.md"), "Older ship\n");
  expect(runCLI(["install", "--agent", "claude", "--skill", "astack"], f.runtime).code).toBe(0);
  const receipt = () => JSON.parse(readFileSync(resolve(parent, ".astack-receipt.json"), "utf8"));
  expect(receipt()).toMatchObject({ version: "0.3.0", versions: { ship: "0.3.0", astack: "0.2.0" } });

  // The later release reused an earlier ship. Its receipt still takes precedence over history.
  writeFileSync(resolve(f.pkg, "release-history.json"), JSON.stringify({ skills: { ship: [receipt().skills.ship] } }));
  setVersion("0.2.1");
  writeFileSync(resolve(f.pkg, "skills/astack/SKILL.md"), "Updated astack\n");
  const update = () => runCLI(["update", "--agent", "claude", "--json"], f.runtime);
  const mixed = update();
  expect(mixed.code).toBe(1);
  expect(JSON.parse(mixed.stdout).actions).toMatchObject([
    { skill: "astack", status: "upgrade", action: "replace" },
    { skill: "ship", status: "newer", action: "skip" },
  ]);
  expect(readFileSync(resolve(parent, "astack/SKILL.md"), "utf8")).toBe("Updated astack\n");
  expect(update().code).toBe(1);
  expect(readFileSync(resolve(parent, "ship/SKILL.md"), "utf8")).toBe("New ship\n");
  expect(runCLI(["update", "--agent", "claude", "--force"], f.runtime).code).toBe(0);
  expect(readFileSync(resolve(parent, "ship/SKILL.md"), "utf8")).toBe("Older ship\n");
  expect(receipt().version).toBe("0.2.1");
  expect(receipt().versions).toBeUndefined();
});
test("a partial install cannot carry a malformed legacy version into a new receipt", () => {
  const f = fixture();
  const parent = resolve(f.project, ".claude/skills");
  expect(runCLI(["install", "--agent", "claude", "--skill", "ship"], f.runtime).code).toBe(0);
  const path = resolve(parent, ".astack-receipt.json");
  const damaged = JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), version: "broken" });
  writeFileSync(path, damaged);
  const result = runCLI(["install", "--agent", "claude", "--skill", "astack"], f.runtime);
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("Invalid astack receipt");
  expect(existsSync(resolve(parent, "astack"))).toBe(false);
  expect(readFileSync(path, "utf8")).toBe(damaged);
});
test("a malformed version map stops an update before any writes", () => {
  const f = fixture();
  const parent = resolve(f.project, ".claude/skills");
  expect(runCLI(["install", "--agent", "claude", "--skill", "ship"], f.runtime).code).toBe(0);
  const path = resolve(parent, ".astack-receipt.json");
  const receipt = JSON.parse(readFileSync(path, "utf8"));
  const installed = readFileSync(resolve(parent, "ship/SKILL.md"), "utf8");
  newRelease(f);
  for (const versions of [null, [], {}, { astack: "0.2.0" }, { ship: "broken" }, { ship: "0.1.0" }, { ship: "0.3.0" }]) {
    writeFileSync(path, JSON.stringify({ ...receipt, versions }));
    const result = runCLI(["update", "--agent", "claude"], f.runtime);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Invalid astack receipt");
    expect(readFileSync(resolve(parent, "ship/SKILL.md"), "utf8")).toBe(installed);
  }
});
test("opening a skill folder in Finder does not count as an edit", () => {
  const f = fixture();
  expect(runCLI(["install", "--agent", "claude"], f.runtime).code).toBe(0);
  for (const folder of ["ship", "ship/scripts"]) writeFileSync(resolve(f.project, ".claude/skills", folder, ".DS_Store"), "Finder");
  const status = () => JSON.parse(runCLI(["status", "--agent", "claude", "--skill", "ship", "--json"], f.runtime).stdout).installations[0].status;
  expect(status()).toBe("matching");
  newRelease(f);
  expect(status()).toBe("upgrade");
  expect(runCLI(["update", "--agent", "claude"], f.runtime).code).toBe(0);
});
// What a disk or Git does to installed files that nobody has edited.
const filesIn = (folder: string) => readdirSync(folder, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile()).map(entry => resolve(entry.parentPath, entry.name)).sort();
const showExecutable = (mode: number) => (folder: string) => { for (const file of filesIn(folder)) chmodSync(file, mode); };
const macFiles = (folder: string) => {
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true }))
    writeFileSync(resolve(entry.parentPath, `._${entry.name}`), Buffer.from([0, 5, 0x16, 7, 0, 2, 0, 0]));
};
const windowsLineEndings = (folder: string) => {
  for (const file of filesIn(folder)) {
    const data = readFileSync(file);
    if (!data.includes(0)) writeFileSync(file, data.toString().replaceAll("\n", "\r\n"));
  }
};
const disks: Record<string, (folder: string) => void> = {
  "WSL's /mnt/c": showExecutable(0o777),
  "exFAT on macOS": folder => { showExecutable(0o700)(folder); macFiles(folder); },
  "a disk where macOS keeps ._ files": macFiles,
  "a Git checkout with CRLF line endings": windowsLineEndings,
  "a CRLF checkout on /mnt/c": folder => { windowsLineEndings(folder); showExecutable(0o777)(folder); },
};
// The current ship skill's hashes, as scripts/history.ts records them once it is an earlier release.
const recorded = (f: ReturnType<typeof fixture>) => {
  const tree = snapshot(resolve(f.pkg, "skills/ship"));
  const ship = [tree.files, tree.files.map(file => ({ ...file, mode: 0 }))].map(files => treeHash({ ...tree, files }));
  return () => writeFileSync(resolve(f.pkg, "release-history.json"), JSON.stringify({ skills: { ship } }));
};
for (const [disk, disguise] of Object.entries(disks)) {
  test(`an untouched copy on ${disk} matches and upgrades`, () => {
    const f = fixture();
    const ship = resolve(f.project, ".claude/skills/ship");
    const status = () => JSON.parse(runCLI(["status", "--agent", "claude", "--skill", "ship", "--json"], f.runtime).stdout).installations[0].status;
    expect(runCLI(["install", "--agent", "claude"], f.runtime).code).toBe(0);
    disguise(ship);
    expect(status()).toBe("matching");
    expect(runCLI(["install", "--agent", "claude"], f.runtime).code).toBe(0);
    // Asking for a fresh copy still gets one.
    const installed = () => snapshot(ship).files.map(file => [file.path, file.data.toString("latin1"), file.mode & 0o111]);
    expect(runCLI(["install", "--agent", "claude", "--skill", "ship", "--force"], f.runtime).code).toBe(0);
    const fresh = snapshot(resolve(f.pkg, "skills/ship")).files.map(file => [file.path, file.data.toString("latin1"), file.mode & 0o111]);
    expect(installed()).toEqual(fresh);
    disguise(ship);
    const history = recorded(f);
    newRelease(f);
    expect(status()).toBe("upgrade");
    // With no receipt, and a new release that dropped an executable bit as 0.17.0 did and set another, only the recorded hashes know this copy.
    rmSync(resolve(dirname(ship), ".astack-receipt.json"));
    chmodSync(resolve(f.pkg, "skills/ship/scripts/example.sh"), 0o644);
    chmodSync(resolve(f.pkg, "skills/ship/references/details.md"), 0o755);
    history();
    expect(status()).toBe("upgrade");
    const update = runCLI(["update", "--agent", "claude"], f.runtime);
    expect([update.code, update.stderr]).toEqual([0, ""]);
    expect(readFileSync(resolve(ship, "SKILL.md"), "utf8")).toBe("New ship\n");
    expect(status()).toBe("matching");
  });
  test(`an edited copy on ${disk} is never overwritten`, () => {
    const f = fixture();
    const parent = resolve(f.project, ".claude/skills");
    const ship = resolve(parent, "ship");
    writeFileSync(resolve(f.pkg, "skills/ship/assets/lines.bin"), Buffer.from([0, 10, 0, 10]));
    const change = (path: string, from: string, to: string) => () => {
      const before = readFileSync(resolve(ship, path), "latin1");
      expect(before).toContain(from);
      writeFileSync(resolve(ship, path), before.replace(from, to), "latin1");
    };
    const edits: Record<string, () => void> = {
      "one letter": change("SKILL.md", "Read", "Reap"),
      "one letter in a reference": change("references/details.md", "complete", "completE"),
      "one space at the end of a line": change("SKILL.md", "name: ship", "name: ship "),
      "one blank line": change("references/details.md", "Keep", "\nKeep"),
      "one carriage return inside a line": change("references/details.md", "Keep", "Ke\rep"),
      "one deleted letter in a script": change("scripts/example.sh", "exit 0", "exit "),
      "one byte of an image": change("assets/pixel.bin", "\x80", "\x81"),
      "line endings written into a binary file": change("assets/lines.bin", "\n", "\r\n"),
      "a file of their own": () => writeFileSync(resolve(ship, "notes.md"), "Mine\n"),
      "a file of their own that starts with ._": () => writeFileSync(resolve(ship, "._notes.md"), "Mine\n"),
      "a deleted file": () => rmSync(resolve(ship, "references/details.md")),
    };
    for (const [edit, apply] of Object.entries(edits)) {
      rmSync(parent, { recursive: true, force: true });
      rmSync(resolve(f.pkg, "release-history.json"), { force: true });
      writeFileSync(resolve(f.pkg, "package.json"), JSON.stringify({ name: "astack-skills", version: "0.2.0", type: "module" }));
      writeFileSync(resolve(f.pkg, "skills/ship/SKILL.md"), "---\nname: ship\ndescription: A skill\n---\nRead this.\n");
      expect(runCLI(["install", "--agent", "claude"], f.runtime).code).toBe(0);
      disguise(ship);
      apply();
      const copy = () => filesIn(ship).map(file => [file, readFileSync(file, "latin1"), statSync(file).mode]);
      const edited = copy();
      const refused = (release: string) => {
        const status = JSON.parse(runCLI(["status", "--agent", "claude", "--skill", "ship", "--json"], f.runtime).stdout).installations[0].status;
        const codes = ["install", "update"].map(command => runCLI([command, "--agent", "claude"], f.runtime).code);
        expect([edit, release, status, ...codes]).toEqual([edit, release, "modified", 1, 1]);
        expect(copy()).toEqual(edited);
      };
      refused("the same release");
      const history = recorded(f);
      newRelease(f);
      history();
      refused("the next release");
    }
  });
}
test("an executable bit someone added to one script still counts as an edit", () => {
  const f = fixture();
  expect(runCLI(["install", "--agent", "claude"], f.runtime).code).toBe(0);
  chmodSync(resolve(f.project, ".claude/skills/ship/SKILL.md"), 0o755);
  expect(JSON.parse(runCLI(["status", "--agent", "claude", "--skill", "ship", "--json"], f.runtime).stdout).installations[0].status).toBe("modified");
});
test("an interrupt during an install waits until the folders are in place", async () => {
  const f = fixture();
  const parent = originalSkills(f);
  const cli = await compiledCLI(f);
  const preload = resolve(f.root, "interrupt.mjs");
  writeFileSync(preload, `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const rename = fs.renameSync;
fs.renameSync = function(source, destination) {
  rename.call(this, source, destination);
  if (!String(destination).includes(".astack-backup-ship-")) return;
  process.kill(process.pid, "SIGINT");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
};
syncBuiltinESMExports();
`);
  const result = Bun.spawnSync(["node", "--import", preload, cli, "install", "--agent", "claude", "--force"], { cwd: f.project });
  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString()).toContain("replace: claude/ship");
  expect(readdirSync(parent).sort()).toEqual([".astack-receipt.json", "astack", "ship"]);
  expect(readFileSync(resolve(parent, "ship/SKILL.md"), "utf8")).toContain("synthetic skill");
});
test("update leaves symlinked skills and parent folders untouched even with force", () => {
  const f = fixture();
  const parent = resolve(f.project, ".claude/skills");
  expect(runCLI(["install", "--agent", "claude"], f.runtime).code).toBe(0);
  const ship = resolve(parent, "ship");
  const outside = resolve(f.root, "outside");
  mkdirSync(outside);
  writeFileSync(resolve(outside, "SKILL.md"), "Outside\n");
  rmSync(ship, { recursive: true });
  symlinkSync(outside, ship);
  symlinkSync(outside, resolve(f.project, ".agents"));
  newRelease(f, ["astack", "ship"]);
  const result = runCLI(["update", "--agent", "all", "--force", "--json"], f.runtime);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout).actions.map((item: any) => item.status)).toEqual(["upgrade", "linked", "linked", "linked"]);
  expect(realpathSync(ship)).toBe(outside);
  expect(realpathSync(resolve(f.project, ".agents"))).toBe(outside);
  expect(readdirSync(outside)).toEqual(["SKILL.md"]);
  expect(readFileSync(resolve(outside, "SKILL.md"), "utf8")).toBe("Outside\n");
});
test("update previews without writing and adds new skills only for an all selection", () => {
  const f = fixture();
  expect(runCLI(["install", "--agent", "claude"], f.runtime).code).toBe(0);
  expect(runCLI(["install", "--agent", "codex", "--skill", "ship"], f.runtime).code).toBe(0);
  const parent = resolve(f.project, ".claude/skills");
  const path = resolve(parent, ".astack-receipt.json");
  const before = readFileSync(path, "utf8");
  const ship = readFileSync(resolve(parent, "ship/SKILL.md"), "utf8");
  const catalogue = JSON.parse(readFileSync(resolve(f.pkg, "catalog.json"), "utf8"));
  catalogue.skills.push({ name: "new-skill", summary: "A skill added to the package" });
  writeFileSync(resolve(f.pkg, "catalog.json"), JSON.stringify(catalogue));
  mkdirSync(resolve(f.pkg, "skills/new-skill"));
  newRelease(f, ["ship", "new-skill"]);
  const args = ["update", "--agent", "all", "--json"];
  const dry = runCLI([...args, "--dry-run"], f.runtime);
  expect(dry.code).toBe(0);
  expect(JSON.parse(dry.stdout)).toMatchObject({ dryRun: true, summary: { install: 1, replace: 2 } });
  expect(readFileSync(path, "utf8")).toBe(before);
  expect(readFileSync(resolve(parent, "ship/SKILL.md"), "utf8")).toBe(ship);
  expect(readdirSync(parent).sort()).toEqual([".astack-receipt.json", "astack", "ship"]);
  const result = runCLI(args, f.runtime);
  expect(result.code).toBe(0);
  expect(readFileSync(resolve(parent, "new-skill/SKILL.md"), "utf8")).toBe("New new-skill\n");
  expect(existsSync(resolve(f.project, ".agents/skills/new-skill"))).toBe(false);
  expect(JSON.parse(readFileSync(path, "utf8")).selection).toBe("all");
});
test("installing one skill by name keeps a full install full, and a selected one selected", () => {
  // The last row is a copy of one skill from before receipts: nothing says the rest was wanted.
  for (const [first, keepReceipt, selection] of [[[], true, "all"], [["--skill", "ship"], true, ["ship"]], [["--skill", "ship"], false, ["ship"]]] as const) {
    const f = fixture();
    const parent = resolve(f.project, ".claude/skills");
    const path = resolve(parent, ".astack-receipt.json");
    expect(runCLI(["install", "--agent", "claude", ...first], f.runtime).code).toBe(0);
    if (!keepReceipt) rmSync(path);
    expect(runCLI(["install", "--agent", "claude", "--skill", "ship"], f.runtime).code).toBe(0);
    expect(JSON.parse(readFileSync(path, "utf8")).selection).toEqual(selection);
    const catalogue = JSON.parse(readFileSync(resolve(f.pkg, "catalog.json"), "utf8"));
    catalogue.skills.push({ name: "new-skill", summary: "A skill added to the package" });
    writeFileSync(resolve(f.pkg, "catalog.json"), JSON.stringify(catalogue));
    mkdirSync(resolve(f.pkg, "skills/new-skill"));
    newRelease(f, ["new-skill"]);
    expect(runCLI(["update", "--agent", "claude"], f.runtime).code).toBe(0);
    expect(existsSync(resolve(parent, "new-skill"))).toBe(selection === "all");
  }
});
test("cursor uses its own project and global folders and stays out of all", () => {
  const f = fixture();
  expect(runCLI(["install", "--agent", "all"], f.runtime).code).toBe(0);
  expect(existsSync(resolve(f.project, ".cursor"))).toBe(false);
  for (const [scope, base] of [["project", f.project], ["global", f.home]] as const) {
    expect(runCLI(["install", "--agent", "cursor", "--scope", scope, "--skill", "ship"], f.runtime).code).toBe(0);
    expect(existsSync(resolve(base, ".cursor/skills/ship/SKILL.md"))).toBe(true);
    expect(existsSync(resolve(base, ".cursor/skills/.astack-receipt.json"))).toBe(true);
  }
});
test("a global Claude install follows CLAUDE_CONFIG_DIR, and the other agents stay in the home folder", () => {
  const f = fixture();
  const claudeConfig = resolve(f.root, "second-account");
  mkdirSync(claudeConfig);
  const runtime = { ...f.runtime, claudeConfig };
  const global = (command: string, ...rest: string[]) => runCLI([command, "--agent", "all", "--scope", "global", ...rest], runtime);
  expect(global("install").code).toBe(0);
  expect(readdirSync(resolve(claudeConfig, "skills")).sort()).toEqual([".astack-receipt.json", "astack", "ship"]);
  expect(existsSync(resolve(f.home, ".agents/skills/ship/SKILL.md"))).toBe(true);
  expect(existsSync(resolve(f.home, ".claude"))).toBe(false);
  // Project installs and a home without the variable are as they were.
  expect(runCLI(["install", "--agent", "claude"], runtime).code).toBe(0);
  expect(existsSync(resolve(f.project, ".claude/skills/ship/SKILL.md"))).toBe(true);
  expect(runCLI(["install", "--agent", "claude", "--scope", "global"], f.runtime).code).toBe(0);
  expect(existsSync(resolve(f.home, ".claude/skills/ship/SKILL.md"))).toBe(true);
  newRelease(f);
  expect(JSON.parse(global("update", "--json").stdout).summary).toMatchObject({ replace: 2, blocked: 0 });
  expect(readFileSync(resolve(claudeConfig, "skills/ship/SKILL.md"), "utf8")).toBe("New ship\n");
  expect(readFileSync(resolve(f.home, ".claude/skills/ship/SKILL.md"), "utf8")).not.toBe("New ship\n");
  const doctor = JSON.parse(runCLI(["doctor", "--json"], runtime).stdout).installations;
  expect(doctor.find((item: any) => item.agent === "claude" && item.scope === "global"))
    .toMatchObject({ target: resolve(claudeConfig, "skills"), counts: { current: 2 } });
});
test("accounts that link to one skills folder share the usual install; any other link is left alone", () => {
  const f = fixture();
  const claudeConfig = resolve(f.root, "second-account");
  mkdirSync(claudeConfig);
  expect(runCLI(["install", "--agent", "claude", "--scope", "global"], f.runtime).code).toBe(0);
  symlinkSync(resolve(f.home, ".claude/skills"), resolve(claudeConfig, "skills"));
  newRelease(f);
  const args = ["--agent", "claude", "--scope", "global"];
  expect(runCLI(["update", ...args], { ...f.runtime, claudeConfig }).code).toBe(0);
  expect(readFileSync(resolve(f.home, ".claude/skills/ship/SKILL.md"), "utf8")).toBe("New ship\n");
  const elsewhere = resolve(f.root, "third-account"), linked = resolve(f.root, "somewhere");
  for (const path of [elsewhere, linked]) mkdirSync(path);
  symlinkSync(linked, resolve(elsewhere, "skills"));
  expect(runCLI(["install", ...args], { ...f.runtime, claudeConfig: elsewhere }).code).toBe(1);
  expect(readdirSync(linked)).toEqual([]);
});
test("status and update say when astack is only in the folder CLAUDE_CONFIG_DIR replaced", () => {
  const f = fixture();
  const claudeConfig = resolve(f.root, "second-account");
  mkdirSync(claudeConfig);
  const args = ["--agent", "claude", "--scope", "global"];
  expect(runCLI(["install", ...args], f.runtime).code).toBe(0);
  const runtime = { ...f.runtime, claudeConfig };
  for (const command of ["status", "update"]) {
    expect(runCLI([command, ...args], runtime)).toMatchObject({ code: 0, stdout: expect.stringContaining("were left alone") });
    expect(JSON.parse(runCLI([command, ...args, "--json"], runtime).stdout).note).toContain(resolve(claudeConfig, "skills"));
  }
  expect(readdirSync(claudeConfig)).toEqual([]);
  expect(runCLI(["install", ...args], runtime).code).toBe(0);
  expect(JSON.parse(runCLI(["status", ...args, "--json"], runtime).stdout).note).toBeUndefined();
  // A copy from before receipts counts too, and so does an account whose skills are links to it.
  rmSync(resolve(f.home, ".claude/skills/.astack-receipt.json"));
  const nested = resolve(f.root, "not-yet/there");
  expect(runCLI(["update", ...args], { ...f.runtime, claudeConfig: nested }).stdout).toContain("not installed there");
  expect(existsSync(dirname(nested))).toBe(false);
  const links = resolve(f.root, "links/skills");
  mkdirSync(links, { recursive: true });
  for (const name of ["astack", "ship"]) symlinkSync(resolve(f.home, ".claude/skills", name), resolve(links, name));
  expect(runCLI(["update", ...args], { ...f.runtime, claudeConfig: dirname(links) }).stdout).toContain("with the variable unset");
});
test("CLAUDE_CONFIG_DIR can name a folder that is not there yet or that ~/.claude links to, but not a file", () => {
  const f = fixture();
  const args = ["--agent", "all", "--scope", "global"];
  const nested = resolve(f.root, "not-yet/there");
  expect(runCLI(["install", ...args], { ...f.runtime, claudeConfig: nested }).code).toBe(0);
  expect(existsSync(resolve(nested, "skills/ship/SKILL.md"))).toBe(true);
  symlinkSync(nested, resolve(f.home, ".claude"));
  newRelease(f);
  expect(runCLI(["update", ...args], { ...f.runtime, claudeConfig: nested }).code).toBe(0);
  expect(readFileSync(resolve(nested, "skills/ship/SKILL.md"), "utf8")).toBe("New ship\n");
  const file = resolve(f.root, "file");
  writeFileSync(file, "");
  expect(runCLI(["status", ...args], { ...f.runtime, claudeConfig: file })).toMatchObject({ code: 1, stderr: expect.stringContaining("not a folder") });
});
test("doctor reports local tools and installations without printing gh output", async () => {
  const f = fixture();
  const cli = await compiledCLI(f);
  const node = Bun.which("node")!;
  const bin = resolve(f.root, "bin");
  mkdirSync(bin);
  for (const name of ["gh", "chrome", "ffmpeg", "git"]) {
    writeFileSync(resolve(bin, name), `#!/bin/sh
test "$1 $2" = "auth token" && test "$NO_PROXY" = "" && test "$HTTPS_PROXY" = "http://127.0.0.1:65536" || exit 1
printf 'synthetic credential\n'
printf 'synthetic credential\n' >&2
case "$GH_STANDIN" in signed-out) exit 1 ;; before-2.103) test $# = 2 || exit 1 ;; esac
`, { mode: 0o755 });
  }
  expect(runCLI(["install", "--agent", "cursor", "--skill", "ship"], f.runtime).code).toBe(0);
  newRelease(f);
  // The installer runs on Node 20 and the scripts need 22, so --strict fails on 20.
  const scriptsReady = Number(Bun.spawnSync([node, "-p", "process.versions.node"]).stdout.toString().split(".")[0]) >= 22;
  const doctor = (standin: string) => {
    const result = Bun.spawnSync([node, cli, "doctor", "--strict", "--json"], {
      cwd: f.project, env: { ...process.env, PATH: bin, CHROME_PATH: resolve(bin, "chrome"), HOME: f.home, GH_STANDIN: standin },
    });
    expect(result.exitCode).toBe(scriptsReady ? 0 : 1);
    expect(result.stderr.toString()).toBe("");
    expect(result.stdout.toString()).not.toContain("synthetic credential");
    return JSON.parse(result.stdout.toString());
  };
  expect(doctor("before-2.103").tools.gh.credentialFound).toBe(true);
  expect(doctor("signed-out").tools.gh.credentialFound).toBe(false);
  const report = doctor("");
  expect(report.tools).toMatchObject({
    node: { version: expect.any(String), cli: true, scriptsReady },
    chrome: { path: resolve(bin, "chrome") },
    gh: { path: resolve(bin, "gh"), credentialFound: true, scripts: ["pr-state.mjs"] },
    ffmpeg: { path: resolve(bin, "ffmpeg"), scripts: ["film.mjs", "fi.mjs"] },
    npm: { path: null, scripts: ["modern-web.mjs"] },
    git: { path: resolve(bin, "git"), scripts: ["pr-state.mjs", "fix-history.mjs"] },
  });
  expect(report.installations).toHaveLength(6);
  expect(report.installations).toContainEqual({
    agent: "cursor", scope: "project", target: resolve(f.project, ".cursor/skills"), version: "0.2.0",
    counts: { current: 0, upgrade: 1, newer: 0, modified: 0, missing: 1, linked: 0 },
  });
  expect(readdirSync(f.project)).toEqual([".cursor"]);
  expect(readdirSync(f.home)).toEqual([]);
});
