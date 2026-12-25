// The film tests, apart from the rest because they are the only ones that need ffmpeg as well as Chrome.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { chrome, node as run, parsed, script } from "./helpers";

// Kept here rather than in helpers: CI installs ffmpeg only for this file, so a test that needs it anywhere else would skip unnoticed.
const ffmpeg = Bun.which("ffmpeg") !== null;
const temp = mkdtempSync(resolve(tmpdir(), "astack-film-"));
afterAll(() => rmSync(temp, { recursive: true, force: true }));
const node = (args: string[]) => run(args, temp);

test.concurrent.skipIf(!chrome || !ffmpeg)("film renders a seekable composition and fails black openings and clock-driven motion", async () => {
  writeFileSync(resolve(temp, "film.html"), `<!doctype html><html data-duration="1"><style>body{margin:0;background:#F6F8FA;font:600 48px Arial,sans-serif;color:#0E1726}
    h1{margin:40px;animation:in .4s both}.bar{position:absolute;left:0;bottom:0;height:12px;background:#2457D6;animation:grow 1s linear both}
    @keyframes in{from{opacity:.5;transform:translateY(20px)}}@keyframes grow{from{width:0}to{width:100%}}</style><h1>Rates you can see</h1><div class="bar"></div></html>`);
  writeFileSync(resolve(temp, "black.html"), `<!doctype html><html data-duration="1"><style>body{margin:0;background:#000}h1{color:#fff;animation:in .2s .8s both}@keyframes in{from{opacity:0}}</style><h1>late</h1></html>`);
  writeFileSync(resolve(temp, "clock.html"), `<!doctype html><style>body{margin:0;background:#fff;font:48px Arial}</style><h1 id=h>0</h1><script>let n=0;setInterval(()=>h.textContent=++n,30)</script>`);
  writeFileSync(resolve(temp, "still.html"), `<!doctype html><style>body{margin:0;background:#F6F8FA;font:48px Arial}</style><h1>Nothing moves here</h1>`);
  const film = (page: string, out: string, ...args: string[]) => node([script("launch", "film.mjs"), page, "--size", "640x360", "--out", resolve(temp, out), ...args]);
  const [ok, black, clock, endless, still] = await Promise.all([
    film("film.html", "film.mp4", "--fps", "12", "--poster", resolve(temp, "poster.png"), "--json"),
    film("black.html", "black.mp4", "--fps", "12"),
    film("clock.html", "clock.mp4", "--fps", "12", "--duration", "1"),
    film("clock.html", "x.mp4"),
    film("still.html", "still.mp4", "--fps", "12", "--duration", "1.5"),
  ]);
  if (ok.code !== 0) throw new Error(`film failed (${ok.code}): ${ok.err}\n${ok.out}`);
  const report = parsed(ok);
  expect([report.width, report.height, report.frames, report.duration]).toEqual([640, 360, 12, 1]);
  expect(readFileSync(resolve(temp, "poster.png")).subarray(1, 4).toString()).toBe("PNG");
  expect(black.code).toBe(1);
  expect(black.out).toContain("opens on black");
  expect(clock.code).toBe(1);
  expect(clock.out).toContain("not deterministic");
  // No --duration, and nothing in the page to read one from.
  expect(endless.code).toBe(2);
  expect(still.code).toBe(1);
  expect(still.out).toContain("nothing moves");
}, 180000);

test.concurrent.skipIf(!chrome || !ffmpeg)("film keeps its length under a shorter audio track", async () => {
  const tone = resolve(temp, "tone.wav");
  Bun.spawnSync(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=duration=0.5", tone]);
  const page = resolve(temp, "bar.html");
  writeFileSync(page, `<!doctype html><html data-duration="1.5"><style>body{margin:0;background:#f6f8fa}div{height:80px;background:#2457d6;animation:g 1.5s linear both}
    @keyframes g{from{width:10%}to{width:100%}}</style><div></div></html>`);
  const r = await node([script("launch", "film.mjs"), page, "--size", "320x180", "--fps", "12", "--audio", tone, "--out", "tone.mp4", "--json"]);
  expect(parsed(r)).toMatchObject({ passed: true, duration: 1.5, findings: [] });
}, 60000);

test.concurrent.skipIf(!chrome || !ffmpeg)("film takes its length from the longest animation, and asks for one when an animation never ends", async () => {
  const page = (name: string, extra: string) => writeFileSync(resolve(temp, name), `<!doctype html><style>body{margin:0;background:#f6f8fa}div{height:80px;background:#2457d6;animation:g .5s linear both}
    i{animation:g 1s linear both${extra}}@keyframes g{from{width:10%}to{width:100%}}</style><div></div><i></i>`);
  page("ends.html", ""); page("loops.html", " infinite");
  const film = (name: string) => node([script("launch", "film.mjs"), `${name}.html`, "--size", "320x180", "--fps", "12", "--out", `${name}.mp4`, "--json"]);
  const [ends, loops, help] = await Promise.all([film("ends"), film("loops"), node([script("launch", "film.mjs"), "--help"])]);
  expect(parsed(ends)).toMatchObject({ passed: true, duration: 1 });
  expect([loops.code, loops.out]).toEqual([2, ""]);
  expect(loops.err).toContain("infinite animations have no end");
  expect(help.out).toContain("A page with an infinite animation has to state its length.");
}, 60000);
