// The film tests, apart from the rest because they are the only ones that need ffmpeg as well as Chrome.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { chrome, ffmpeg, node as run, parsed, script } from "./helpers";

const temp = mkdtempSync(resolve(tmpdir(), "astack-film-"));
afterAll(() => rmSync(temp, { recursive: true, force: true }));
const node = (args: string[]) => run(args, temp);

test.concurrent.skipIf(!chrome || !ffmpeg)("film renders a seekable composition and fails black openings and clock-driven motion", async () => {
  writeFileSync(resolve(temp, "film.html"), `<!doctype html><html data-duration="1"><style>body{margin:0;background:#F6F8FA;font:600 48px Arial,sans-serif;color:#0E1726}
    h1{margin:40px;animation:in .4s both}.bar{position:absolute;left:0;bottom:0;height:12px;background:#2457D6;animation:grow 1s linear both}
    @keyframes in{from{opacity:.5;transform:translateY(20px)}}@keyframes grow{from{width:0}to{width:100%}}</style><h1>Rates you can see</h1><div class="bar"></div></html>`);
  const ok = await node([script("launch", "film.mjs"), "film.html", "--size", "640x360", "--fps", "12", "--out", resolve(temp, "film.mp4"),
    "--poster", resolve(temp, "poster.png"), "--json"]);
  if (ok.code !== 0) throw new Error(`film failed (${ok.code}): ${ok.err}\n${ok.out}`);
  const report = parsed(ok);
  expect([report.width, report.height, report.frames, report.duration]).toEqual([640, 360, 12, 1]);
  expect(readFileSync(resolve(temp, "poster.png")).subarray(1, 4).toString()).toBe("PNG");
  writeFileSync(resolve(temp, "black.html"), `<!doctype html><html data-duration="1"><style>body{margin:0;background:#000}h1{color:#fff;animation:in .2s .8s both}@keyframes in{from{opacity:0}}</style><h1>late</h1></html>`);
  const black = await node([script("launch", "film.mjs"), "black.html", "--size", "640x360", "--fps", "12", "--out", resolve(temp, "black.mp4")]);
  expect(black.code).toBe(1);
  expect(black.out).toContain("opens on black");
  writeFileSync(resolve(temp, "clock.html"), `<!doctype html><style>body{margin:0;background:#fff;font:48px Arial}</style><h1 id=h>0</h1><script>let n=0;setInterval(()=>h.textContent=++n,30)</script>`);
  const clock = await node([script("launch", "film.mjs"), "clock.html", "--size", "640x360", "--fps", "12", "--duration", "1", "--out", resolve(temp, "clock.mp4")]);
  expect(clock.code).toBe(1);
  expect(clock.out).toContain("not deterministic");
  expect((await node([script("launch", "film.mjs"), "clock.html", "--size", "640x360", "--out", resolve(temp, "x.mp4")])).code).toBe(2);
  writeFileSync(resolve(temp, "still.html"), `<!doctype html><style>body{margin:0;background:#F6F8FA;font:48px Arial}</style><h1>Nothing moves here</h1>`);
  const still = await node([script("launch", "film.mjs"), "still.html", "--size", "640x360", "--fps", "12", "--duration", "1.5", "--out", resolve(temp, "still.mp4")]);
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
