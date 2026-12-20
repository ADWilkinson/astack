// What the script tests share: where a skill's script lives, how to run it, and which browser is here.
import { existsSync } from "node:fs";
import { resolve } from "node:path";

export const root = resolve(import.meta.dir, "..");
export const script = (skill: string, name: string) => resolve(root, "skills", skill, "scripts", name);

export const chrome = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find(p => p && existsSync(p));
export const ffmpeg = Bun.which("ffmpeg") !== null;

export type Run = { code: number | null; out: string; err: string };

// Async so an in-process fixture server can answer while the script runs.
export async function node(args: string[], cwd: string, env: Record<string, string> = {}): Promise<Run> {
  const p = Bun.spawn(["node", ...args], { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", ...env } });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out, err };
}

// Parse a script's JSON output, surfacing its stderr when it printed nothing useful.
export function parsed(r: Run) {
  try { return JSON.parse(r.out); }
  catch { throw new Error(`script exited ${r.code} without JSON\nstderr: ${r.err}\nstdout: ${r.out}`); }
}
