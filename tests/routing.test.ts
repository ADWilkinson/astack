import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const evals = resolve(import.meta.dir, "../evals");
const scorer = resolve(evals, "routing/score.py");
const simple = [{ q: "fix a typo", expect: [] }, { q: "verify a release", expect: ["ship"] }];
function run(result: unknown, baseline?: unknown, cases: unknown = simple) {
  const dir = mkdtempSync(resolve(tmpdir(), "astack-routing-"));
  try {
    writeFileSync(resolve(dir, "cases.json"), JSON.stringify(cases));
    writeFileSync(resolve(dir, "run.json"), JSON.stringify(result));
    const args = ["python3", scorer, resolve(dir, "cases.json"), resolve(dir, "run.json")];
    if (baseline !== undefined) {
      writeFileSync(resolve(dir, "before.json"), JSON.stringify(baseline));
      args.push("--compare", resolve(dir, "before.json"));
    }
    return Bun.spawnSync(args);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test("routing rejects missing no-skill results instead of counting them as passes", () => {
  expect(run({ "2": ["ship"] }).exitCode).toBe(2);
});
test("routing rejects extra ids and malformed selections", () => {
  expect(run({ "1": [], "2": ["ship"], "3": [] }).exitCode).toBe(2);
  expect(run({ "1": "", "2": ["ship"] }).exitCode).toBe(2);
});
test("a complete correct routing run passes and a wrong selection fails", () => {
  expect(run({ "1": [], "2": ["ship"] }).exitCode).toBe(0);
  expect(run({ "1": ["astack"], "2": ["ship"] }).exitCode).toBe(1);
});
test("a run passes only when the skills the case expects actually loaded", () => {
  const one = (loaded: string[], rules: object) => run({ "1": loaded }, undefined, [{ q: "a request", ...rules }]).exitCode;
  const both = { expect: ["astack", "ship"], also_ok: ["context"] };
  expect(one(["astack", "ship"], both)).toBe(0);
  expect(one(["astack", "ship", "context"], both)).toBe(0);
  expect(one(["astack"], both)).toBe(1);
  expect(one(["context"], both)).toBe(1);
  expect(one(["astack", "ship", "deslop"], both)).toBe(1);
  const either = { any_of: ["web-graphics", "launch"], also_ok: ["deslop"] };
  expect(one(["launch"], either)).toBe(0);
  expect(one(["web-graphics", "launch", "deslop"], either)).toBe(0);
  expect(one(["deslop"], either)).toBe(1);
  expect(one([], either)).toBe(1);
  expect(one(["context"], { expect: [], also_ok: ["context"] })).toBe(0);
  for (const unusable of [{}, { any_of: [] }, { expect: ["ship"], any_of: ["launch"] }]) expect(one([], unusable)).toBe(2);
});
test("every recorded run still scores what the results report", () => {
  const recorded: [cases: string, run: string, passed: number, of: number][] = [
    ["cases", "routing/run-2026-10-26", 42, 42], ["cases", "routing/run-2026-10-27", 48, 48],
    ["cases-hard", "routing/run-hard-2026-10-26", 24, 24], ["cases-hard", "routing/run-hard-2026-10-27", 27, 27],
    ...([["before-ship-description", 50, 25, 8], ["a", 50, 25, 9], ["b", 50, 23, 10]] as const).flatMap(([run, direct, hard, verification]) => [
      ["cases", `results/routing-2026-11-17/cases-${run}`, direct, 50],
      ["cases-hard", `results/routing-2026-11-17/cases-hard-${run}`, hard, 27],
      ["cases-modern-web", `results/routing-2026-11-17/cases-modern-web-${run}`, 6, 6],
      ["cases-verification", `results/routing-2026-11-17/cases-verification-${run}`, verification, 10],
    ] as [string, string, number, number][]),
  ];
  for (const [cases, file, passed, of] of recorded) {
    const result = Bun.spawnSync(["python3", scorer, resolve(evals, `routing/${cases}.json`), resolve(evals, `${file}.json`), "--first", String(of)]);
    expect(`${file}: ${result.stdout.toString().split("\n")[0]}`).toBe(`${file}: ${passed}/${of} routed correctly`);
  }
});
test("equal totals still expose per-task regressions and improvements", () => {
  const result = run({ "1": ["context"], "2": ["ship"] }, { "1": [], "2": [] });
  expect(result.exitCode).toBe(1);
  const text = result.stdout.toString();
  expect(text).toContain("REGRESSED 1");
  expect(text).toContain("IMPROVED 2");
});
