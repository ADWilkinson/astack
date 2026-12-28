// What the browser scripts must not let through, and must not complain about. Every case here was a real
// fault: a check that passed a broken page, failed a sound one, or never ended.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { chrome, node, parsed, root, script } from "./helpers";

const temp = mkdtempSync(resolve(tmpdir(), "astack-browser-"));
afterAll(() => rmSync(temp, { recursive: true, force: true }));
const run = (skill: string, name: string, ...args: string[]) => node([script(skill, name), ...args], temp);
const file = (name: string, body: string) => { writeFileSync(resolve(temp, name), body); return resolve(temp, name); };
const phone = `<meta name="viewport" content="width=device-width, initial-scale=1">`;
// A face each platform has, so a healthy page never falls back.
const face = process.platform === "linux" ? "Liberation Sans" : "Arial";

const drawing = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect id="base" width="266" height="40"/></svg>`;

let server: ReturnType<typeof Bun.serve>, base = "";
const stalled = new Set<string>();
beforeAll(() => {
  server = Bun.serve({ port: 0, idleTimeout: 60, fetch(req) {
    const html = (body: string, status = 200) => new Response(`<!doctype html>${phone}${body}`, { status, headers: { "content-type": "text/html" } });
    const { pathname, search } = new URL(req.url);
    switch (pathname) {
      case "/": return html("<h1>Fine</h1>");
      case "/drawing": return new Response(drawing, { headers: { "content-type": "image/svg+xml" } });
      case "/blue": return Bun.sleep(400).then(() => new Response(`<svg xmlns="http://www.w3.org/2000/svg" width="390" height="500"><rect width="390" height="500" fill="#00f"/></svg>`, { headers: { "content-type": "image/svg+xml" } }));
      case "/page.svg": return new Response("<!doctype html><h1>A page about a drawing</h1>", { headers: { "content-type": "text/html" } });
      case "/alert": return html(`<script>alert("Read me first")</script><h1>After the alert</h1>`);
      case "/frame": return html(`<h1>Sound page</h1><iframe src="/gone"></iframe>`);
      case "/slow": return html(`<h1>Still loading</h1><img src="/stall${search}">`);
      // Headers never come, so the page's load event never does either.
      case "/stall": stalled.add(search); return new Promise<Response>(() => {});
      default: return html("<h1>Not here</h1>", 404);
    }
  } });
  base = `http://localhost:${server.port}`;
});
afterAll(() => server.stop(true));

test("shoot refuses arguments it cannot use instead of capturing something else", async () => {
  const page = file("plain.html", "<h1>Plain</h1>");
  const cases = [["--widths", "abc"], ["--widths", "390px,1440"], ["--height", "tall"], ["--themes", "drak"], ["--motion", "reduced"], ["--wait", "abc"],
    ["--wait", ""], ["--frames", "abc"], ["--frames", "1.5"], ["--every", "0"], ["--scale", "0"], ["--nope"], ["-x"], [page]];
  const runs = await Promise.all(cases.map(args => run("dogfood", "shoot.mjs", page, ...args)));
  expect(runs.map((r, i) => [cases[i], r.code, r.out])).toEqual(cases.map(args => [args, 1, ""]));
  const missing = await run("dogfood", "shoot.mjs", "no-such-page.html");
  expect([missing.code, missing.err]).toEqual([1, "shoot: File not found: no-such-page.html\n"]);
});

test("a browser script says what is wrong with CHROME_PATH", async () => {
  const r = await node([script("dogfood", "shoot.mjs"), file("plain.html", "<h1>Plain</h1>")], temp, { CHROME_PATH: temp });
  expect([r.code, r.err]).toEqual([1, `shoot: CHROME_PATH is not a browser binary: ${temp}\n`]);
});

test("Chrome keeps its sandbox unless the person running the script turns it off", async () => {
  // Stands in for a container that forbids the sandbox: it records how it was called and refuses to start.
  const browser = file("no-sandbox-here.sh", `#!/bin/sh\necho "$@" >> "$0.log"\necho "No usable sandbox!" >&2\nexit 1\n`);
  chmodSync(browser, 0o755);
  const page = file("plain.html", "<h1>Plain</h1>"), log = () => readFileSync(`${browser}.log`, "utf8");
  const r = await node([script("dogfood", "shoot.mjs"), page], temp, { CHROME_PATH: browser, CI: "true", SHOOT_CHROME_FLAGS: "" });
  expect(r.code).toBe(1);
  expect(log()).not.toContain("--no-sandbox");
  expect(r.err).toContain("set SHOOT_CHROME_FLAGS=--no-sandbox if you trust the pages");
  await node([script("dogfood", "shoot.mjs"), page], temp, { CHROME_PATH: browser, SHOOT_CHROME_FLAGS: "--no-sandbox" });
  expect(log()).toContain("--no-sandbox");
}, 30000);

test("fi prints help, and refuses options and palettes it does not know", async () => {
  const icons = resolve(root, "skills/web-graphics/kit/icons.ts");
  expect((await run("web-graphics", "fi.mjs", "-h")).code).toBe(0);
  for (const [args, message] of [[["--pallete", "matcha"], "unknown option --pallete"], [["--px", "big"], "--px takes a number"],
    [["--palette"], "--palette needs a value"], [["--palette", "{main:1}"], "--palette is not a palette name, JSON or a .json file"]] as const) {
    const r = await run("web-graphics", "fi.mjs", "frame", icons, "coins", "0", ...args);
    expect(r.code).toBe(1);
    expect(r.err).toStartWith(`fi: ${message}`);
    expect(r.err).not.toContain("    at ");
  }
  for (const frame of ["peak", "", undefined]) {
    const r = await run("web-graphics", "fi.mjs", "frame", icons, "coins", ...(frame === undefined ? [] : [frame]));
    expect({ frame, code: r.code, err: r.err }).toEqual({ frame, code: 1, err: "fi: frame needs <name> <frame>, and the frame is a number\n" });
  }
});

describe.skipIf(!chrome)("in a browser", () => {
  test.concurrent("shoot captures a page that opens an alert, and one whose iframe is missing", async () => {
    const [alert, frame, gone] = await Promise.all(["/alert", "/frame", "/gone"].map((path, i) =>
      run("dogfood", "shoot.mjs", base + path, "--widths", "390", "--themes", "light", "--wait", "0", "--out", `page-${i}`, "--json")));
    expect(alert.code).toBe(0);
    expect(parsed(alert).captures[0]).toMatchObject({ loadError: null, consoleErrors: ["alert dialog: Read me first"] });
    expect(frame.code).toBe(0);
    expect(parsed(frame).captures[0]).toMatchObject({ loadError: null, failedRequests: [`404 ${base}/gone`] });
    expect(gone.code).toBe(1);
    expect(parsed(gone).captures[0].loadError).toBe("page returned HTTP 404");
  }, 60000);

  test.concurrent("shoot fails when --click matches nothing, and runs the phone checks without a viewport tag", async () => {
    const page = file("no-viewport.html", `<!doctype html><button style="width:30px;height:30px">x</button>`);
    const [click, plain] = await Promise.all([["--click", "#menu", "--out", "click"], ["--out", "no-viewport"]].map(args =>
      run("dogfood", "shoot.mjs", page, "--widths", "390", "--themes", "light", "--wait", "0", "--json", ...args)));
    expect(click.code).toBe(1);
    expect(parsed(click).captures[0].loadError).toBe("--click matched nothing: #menu");
    expect(plain.code).toBe(0);
    expect(parsed(plain).captures[0]).toMatchObject({ phoneLayoutWidth: 980, smallTapTargets: ["x 30x30"], selectableControls: ["x"] });
  }, 60000);

  test.concurrent("shoot shows a drawing at its own size on a phone, however it is served", async () => {
    const at = async (target: string, out: string) => parsed(await run("dogfood", "shoot.mjs", target, "--widths", "360", "--height", "260",
      "--themes", "light", "--wait", "0", "--out", out, "--json")).captures[0].phoneLayoutWidth;
    expect(await Promise.all([at(file("drawing.svg", drawing), "svg-file"), at(`${base}/drawing`, "svg-served"), at(`${base}/page.svg`, "svg-page")]))
      .toEqual([null, null, 980]);
  }, 60000);

  test.concurrent("shoot --full shows a tall page once, down to a lazy picture at the end", async () => {
    // At the default scale of 2, one picture holds 4,096px of page. The page's own load handler has to survive.
    const page = file("full-tall.html", `<!doctype html>${phone}<style>body{margin:0}div,img{display:block;width:100%;height:4096px}img{height:500px;opacity:0}</style>
      ${["#f00", "#0f0", "#ff0"].map(colour => `<div style="background:${colour}"></div>`).join("")}<img alt="" loading="lazy" onload="this.style.opacity = 1" src="${base}/blue">`);
    const r = await run("launch", "shoot.mjs", page, "--full", "--widths", "390", "--themes", "light", "--wait", "0", "--out", "full-tall", "--json");
    const pictures = parsed(r).captures[0].files.map((path: string) => {
      const png = readFileSync(resolve(temp, path)), data = [];
      for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12) if (png.toString("latin1", at + 4, at + 8) === "IDAT") data.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
      // A picture's first pixel is stored as it is, after the row's filter byte.
      return [basename(path), png.readUInt32BE(20), inflateSync(Buffer.concat(data)).subarray(1, 4).toString("hex")];
    });
    expect(pictures).toEqual([["390-light.png", 8192, "ff0000"], ["390-light-2.png", 8192, "00ff00"], ["390-light-3.png", 8192, "ffff00"], ["390-light-4.png", 1000, "0000ff"]]);
  }, 60000);

  test.concurrent("shoot --full captures where a page went while its pictures were loading", async () => {
    const page = file("full-moves.html", `<!doctype html>${phone}<div style="height:9000px"></div><img alt="" loading="lazy" src="${base}/stall?full-moves">
      <script>addEventListener("load", () => setTimeout(() => location.replace("${base}/"), 500))</script>`);
    const r = await run("launch", "shoot.mjs", page, "--full", "--widths", "390", "--themes", "light", "--out", "full-moves", "--json");
    expect([r.code, parsed(r).captures[0].files.length, parsed(r).captures[0].scrollHeight]).toEqual([0, 1, 844]);
  }, 60000);

  test.concurrent("shoot --shift compares every marked region, not the first 80", async () => {
    const page = (name: string, top: number) => file(name, `<!doctype html>${phone}<style>body{margin:0}i{display:block;height:1px}</style>
      ${Array.from({ length: 100 }, (_, i) => `<i id="r${i}"></i>`).join("")}<button id="buy" style="position:absolute;top:${top}px">Buy</button>`);
    const r = await run("ship", "shoot.mjs", page("shift-a.html", 200), "--shift", page("shift-b.html", 500), "--widths", "390", "--themes", "light", "--wait", "0", "--out", "regions", "--json");
    expect(r.code).toBe(1);
    const [capture] = parsed(r).captures;
    expect(capture.shift.shifts.map((s: any) => [s.key, s.dy])).toEqual([["#buy", 300]]);
    expect([capture.regionCount, capture.regions.length]).toEqual([101, 80]);
  }, 60000);

  // Twenty seconds is the limit the scripts wait for a load, so these two take that long.
  test.concurrent("a page that never finishes loading fails, and shoot still shows how far it got", async () => {
    const [shot, taste] = await Promise.all([
      run("dogfood", "shoot.mjs", `${base}/slow`, "--widths", "390", "--themes", "light", "--wait", "0", "--out", "slow", "--json"),
      run("web-design", "taste.mjs", `${base}/slow`, "--widths", "1440", "--wait", "0", "--out", "slow-taste")]);
    expect(shot.code).toBe(1);
    const [capture] = parsed(shot).captures;
    expect(capture.loadError).toBe("page did not finish loading within 20s");
    expect(existsSync(resolve(temp, capture.files[0]))).toBe(true);
    expect([taste.code, taste.err]).toEqual([1, "taste: page did not finish loading within 20s\n"]);
  }, 90000);

  // Chrome's whole process group carries the temp folder in its arguments, which is how these two find it.
  const inFolder = (dir: string) => Bun.spawnSync(["pgrep", "-f", dir]).stdout.toString().split("\n").filter(Boolean).map(Number).filter(pid => pid !== process.pid);
  const midLoad = async (name: string, skill: string, tool: string, ...args: string[]) => {
    const dir = resolve(temp, `${name}-tmp`);
    mkdirSync(dir);
    const p = Bun.spawn(["node", script(skill, tool), `${base}/slow?${name}`, "--out", name, ...args], { cwd: temp, stdout: "pipe", stderr: "pipe", env: { ...process.env, TMPDIR: dir } });
    for (let i = 0; !stalled.has(`?${name}`) && i < 400; i++) await Bun.sleep(50);
    expect([...stalled]).toContain(`?${name}`);
    return { p, dir };
  };
  test.concurrent("losing the browser fails the run, and stopping the run takes the browser with it", async () => {
    const [lost, stopped] = await Promise.all([midLoad("lost", "dogfood", "shoot.mjs", "--widths", "390", "--themes", "light"), midLoad("stopped", "launch", "render-gate.mjs")]);
    for (const pid of inFolder(lost.dir).filter(pid => pid !== lost.p.pid)) {
      // Killing the browser ends its helpers, so one may be gone before its turn.
      try { process.kill(pid, "SIGKILL"); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
    }
    expect([await lost.p.exited, await new Response(lost.p.stderr).text()]).toEqual([1, "shoot: browser connection closed\n"]);
    expect(readdirSync(lost.dir)).toEqual([]);

    stopped.p.kill("SIGINT");
    expect(await stopped.p.exited).toBe(2);
    for (let i = 0; inFolder(stopped.dir).length && i < 40; i++) await Bun.sleep(50);
    expect(inFolder(stopped.dir)).toEqual([]);
    expect(readdirSync(stopped.dir)).toEqual([]);
  }, 60000);

  test.concurrent("a helper that outlives the browser does not hold the run open", async () => {
    // Chrome's crash reporter and updater run in a session of their own and inherit its stderr.
    const wrapper = resolve(temp, "lingering-chrome");
    writeFileSync(wrapper, `#!/bin/sh\nperl -e 'use POSIX; exit if fork; setsid(); sleep 45' &\nexec "${chrome}" "$@"\n`, { mode: 0o755 });
    const started = Date.now();
    const r = await node([script("dogfood", "shoot.mjs"), `${base}/`, "--widths", "390", "--themes", "light", "--wait", "0", "--out", "linger"], temp, { CHROME_PATH: wrapper });
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(Date.now() - started).toBeLessThan(40000);
  }, 60000);

  test.concurrent("taste refuses an error page, and reports the face and colours that painted", async () => {
    const page = file("brand.html", `<!doctype html><style>body{margin:0;background:oklch(0.984 0.003 247.858);font:16px "Brand Sans Missing","${face}",sans-serif;color:oklch(0.279 0.041 260.031)}
      a{color:oklch(0.623 0.214 259.815)}</style><p>${"What the reference says it uses and what it paints. ".repeat(4)}</p><a href="#">Start</a>`);
    const [gone, r] = await Promise.all([run("web-design", "taste.mjs", `${base}/gone`, "--widths", "1440", "--wait", "0", "--out", "gone-taste"),
      run("web-design", "taste.mjs", page, "--widths", "1440", "--wait", "0", "--out", "brand-taste", "--json")]);
    expect([gone.code, gone.err]).toEqual([1, "taste: page returned HTTP 404\n"]);
    expect(r.code).toBe(0);
    const { digest } = parsed(r).widths[0];
    expect(digest.fonts.map((f: any) => f.value)).toEqual([face]);
    expect(digest.warnings.join()).toContain(`"Brand Sans Missing" is asked for but ${face} painted`);
    expect([digest.ground, ...digest.ink.map((i: any) => i.value)]).toEqual(["#f8fafc", "#1d293d", "#2b7fff"]);
  }, 60000);

  test.concurrent("taste measures every width of an address with a fragment, and keeps the keyframes of each animation", async () => {
    const page = file("motion.html", `<!doctype html><style>p{animation:fade 1s,slide 2s}@keyframes fade{from{opacity:.5}}@keyframes slide{from{translate:9px}}@keyframes unused{from{opacity:0}}</style><p>Moves twice</p>`);
    const [fragment, motion] = await Promise.all([run("web-design", "taste.mjs", `${base}/#prices`, "--widths", "1440,390", "--wait", "0", "--out", "fragment-taste", "--json"),
      run("web-design", "taste.mjs", page, "--widths", "1440", "--wait", "0", "--out", "motion-taste", "--json")]);
    expect([fragment.code, fragment.err]).toEqual([0, ""]);
    expect(parsed(fragment).widths.map((w: any) => w.digest.viewport.width)).toEqual([1440, 390]);
    expect(Object.keys(parsed(motion).widths[0].digest.keyframes)).toEqual(["fade", "slide"]);
  }, 60000);

  const gate = async (name: string, body: string, ...args: string[]) => {
    const r = await run("launch", "render-gate.mjs", file(name, body), "--out", "gate", "--json", ...args);
    return { code: r.code, findings: parsed(r).renders[0].findings.map((f: any) => `${f.check}: ${f.message}`), note: parsed(r).renders[0].note };
  };
  const card = (css: string, body: string) => `<!doctype html><style>body{margin:0;font:40px "${face}",sans-serif;background:#fff;color:#111}${css}</style>${body}`;

  test.concurrent("render-gate finds text cut by a parent, below a card and painted invisibly", async () => {
    const [parent, tall, page, faded] = await Promise.all([
      gate("parent.html", card(".box{width:200px;height:60px;overflow:hidden}p{margin:0;white-space:nowrap}", `<div class="box"><p>Copy that a parent cuts</p></div>`), "--size", "600x400"),
      gate("tall.html", card("p{margin:0;font-size:90px}", "<p>A headline so long that it runs past the bottom of the card it was set on</p>"), "--size", "600x400", "--canvas"),
      gate("tall-page.html", card("p{margin:0;font-size:90px}", "<p>A headline so long that it runs past the bottom of the card it was set on</p>"), "--size", "600x400"),
      gate("faded.html", card("div{opacity:0}", "<h1>Shown</h1><div><p>Rates you can see</p></div>"), "--size", "600x400", "--expect", "Shown", "--expect", "Rates you can see"),
    ]);
    expect(parent.findings).toEqual([`clip: text cut off by div.box: p "Copy that a parent cuts"`]);
    expect(tall.findings).toEqual([`clip: text cropped by the canvas edge: p "A headline so long that it runs past the"`]);
    expect(page.findings).toEqual([]);
    expect(page.note).toContain("pass --canvas");
    expect(faded.findings).toEqual([`copy: in the page but not visible: "Rates you can see"`]);
  }, 60000);

  test.concurrent("render-gate leaves sound layouts alone", async () => {
    const css = `.btn{position:relative;overflow:hidden;display:inline-block;line-height:1;background:#eee}
      .btn::after{content:"";position:absolute;inset:0;left:100%;width:100%}
      .clip{overflow:hidden;height:1px}.tip{position:absolute;top:200px;left:300px}
      .slides{overflow:hidden;width:300px;white-space:nowrap;font-size:20px}.slide{display:inline-block;width:300px}
      pre{width:200px;overflow-x:auto;font:20px "${face}"}.long{height:900px}`;
    const [fine, icon, unstyled] = await Promise.all([
      gate("fine.html", card(css, `<button class="btn" style="font:40px '${face}';color:#111;border:0">Buy now</button>
        <div class="clip"><span class="tip">Placed against the page, so nothing cuts it</span></div>
        <div class="slides"><span class="slide">First slide</span><span class="slide">Second slide</span></div>
        <pre>const line = "long enough that the code block scrolls sideways";</pre><div class="long"></div>`), "--size", "900x600", "--expect", "Buy now"),
      (async () => parsed(await run("launch", "render-gate.mjs", `${base}/`, "--out", "gate-http", "--json")).renders[0].findings)(),
      gate("unstyled.html", "<!doctype html><h1>No face asked for</h1>", "--design", file("BRAND.md", `---\ntypography:\n  body: "${face}"\n---\n`)),
    ]);
    expect(fine.findings).toEqual([]);
    // No favicon is not a failed request of the page, and a page that names no face cannot have lost it.
    expect(icon).toEqual([]);
    expect(unstyled.findings.map((f: string) => f.replace(/"Times[^"]*"/, "the default"))).toEqual([`fonts: the default is not a face in ${resolve(temp, "BRAND.md")}: h1 "No face asked for"`]);
  }, 60000);

  test.concurrent("render-gate reads tokens in any colour syntax and checks an SVG file", async () => {
    file("oklch.css", `:root{--bg:oklch(1 0 0);--ink:oklch(0.279 0.041 260.031);--line:#2b7fff80}`);
    const drawing = (fill: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200" width="400" height="200"><rect width="400" height="200" fill="oklch(1 0 0)"/>
      <g><defs><path id="p" d="M0 0h9v9z"/></defs><line x1="0" y1="190" x2="400" y2="190" stroke="#2b7fff" stroke-width="4"/>
      <text x="20" y="60" font-family="${face}" font-size="30" fill="${fill}"><tspan>Rates you</tspan><tspan x="20" dy="36">can see</tspan></text></g></svg>`;
    const [ok, off] = await Promise.all([
      gate("ok.svg", drawing("oklch(0.279 0.041 260.031)"), "--size", "400x200", "--design", "oklch.css", "--expect", "Rates you can see"),
      gate("off.svg", drawing("red"), "--size", "400x200", "--design", "oklch.css", "--expect", "Rates you can keep"),
    ]);
    expect(ok.findings).toEqual([]);
    expect(off.findings).toEqual([`copy: missing or changed: "Rates you can keep"`, "colour: rgb(255, 0, 0) is not a token: fill on text"]);
  }, 60000);

  test.concurrent("render-gate holds a page to the faces of its DESIGN.md, and says when it could not", async () => {
    const design = (name: string, ...typography: string[]) => file(name, ["---", "colors:", '  bg: "#ffffff"', '  ink: "#111111"', "typography:", ...typography.map(line => `  ${line}`), "---", ""].join("\r\n"));
    const run = async (name: string, ...typography: string[]) => gate(`${name}.html`, card("", "<p>Rates</p>"), "--name", name, "--canvas", "--design", design(`${name}.md`, ...typography));
    const [other, listed, elsewhere] = await Promise.all([run("faces-other", "text: Inter, sans-serif", "numerals: tabular and even"), run("faces-listed", "display: Futura", `text: ${face}, sans-serif`), run("faces-elsewhere", "text: var(--body)")]);
    expect(other.findings).toEqual([`fonts: "${face}" is not a face in ${resolve(temp, "faces-other.md")}: p "Rates"`]);
    expect([listed.findings, elsewhere.findings]).toEqual([[], []]);
    expect(elsewhere.note).toContain("fonts not compared");
  }, 60000);

  test.concurrent("iso leaves no label cut off, in the face the page gives it", async () => {
    const { compile } = await import(script("web-graphics", "iso.mjs"));
    const label = (text: string, extra = {}) => ({ label: [1, 1, 1], text, ...extra });
    const svg: string = compile({ padding: 0, items: [{ box: [0, 0, 0, 2, 2, 1], fill: "#eeeeee" }, label("Delivered to the front door of the customer"), label("WAREHOUSE WITH COLD ROOM", { anchor: "start" }),
      label("Commission mmm www", { anchor: "end", size: 20 }), label("\u6771\u4eac\u90fd\u5343\u4ee3\u7530\u533a \u2192 \u5927\u962a", { size: 30 })] });
    const [, width, height] = /width="(\d+)" height="(\d+)"/.exec(svg)!;
    const { findings } = await gate("labels.html", card("svg{display:block}", svg), "--size", `${width}x${height}`, "--canvas");
    expect(findings.filter((f: string) => f.startsWith("clip"))).toEqual([]);
  }, 60000);

  test.concurrent("pdf keeps another document's pages, and judges size and clipping by what prints", async () => {
    const dir = resolve(temp, "pages");
    mkdirSync(dir);
    for (const name of ["report-summary-01.png", "report-chart-2.png", "report-2.png", "report-07.png"]) writeFileSync(resolve(dir, name), "x");
    const sheet = (body: string) => `<!doctype html><style>@page{size:A4;margin:0}body{margin:0;font:12pt "${face}"}.page{position:relative;width:210mm;height:297mm;overflow:hidden}
      .turned{display:inline-block;margin:40px;font-size:9pt;rotate:0deg;transform:rotate(90deg)}.screen{font-size:4pt}@media print{.screen{display:none}}
      .card{position:relative;overflow:hidden;width:300px;padding:20px}.card h2{line-height:1;overflow:hidden}.blob{position:absolute;right:-40px;bottom:-40px;width:90px;height:90px;border-radius:50%;background:#eee}
      .cut{width:80px;overflow:hidden;white-space:nowrap}.half{transform:scale(.5)}.shut{height:0;overflow:hidden}
      .spoken{position:absolute;right:0;width:1px;height:1px;overflow:hidden;white-space:nowrap;clip-path:inset(50%)}</style><div class="page">${body}</div>`;
    const [ok, bad, wrapped] = await Promise.all([
      run("web-graphics", "pdf.mjs", file("report.html", sheet(`<span class="turned">Axis label</span><div class="screen"><p>Only on screen</p></div>
        <div class="card"><h2>Renewals</h2><p>Forty two customers renewed.</p><i class="blob"></i></div>
        <span class="spoken">Read out by a <b>screen reader</b> and never printed</span>`)), "--wait", "0", "--json"),
      run("web-graphics", "pdf.mjs", file("other.html", sheet(`<div class="cut"><p>A line that its box cuts</p></div><p class="half">Half size</p><div class="shut">Folded away</div>`)), "--pages", "other-pages", "--wait", "0", "--json"),
      // The first two boxes hide nothing in them, so the text is not words for a screen reader. The third does cut its line.
      run("web-graphics", "pdf.mjs", file("wrapped.html", `<main style="display:contents;overflow:hidden">${sheet(`<div class="cut"><p>A line that its box cuts</p></div><div style="width:0;height:0;overflow:hidden"><p class="half" style="position:absolute;top:200px;left:40px">Half size</p></div>
        <div style="width:90px;height:40px;overflow:hidden;scale:1"><p style="position:absolute;white-space:nowrap">A line a scaled box holds</p></div>`)}</main>`), "--pages", "wrapped-pages", "--wait", "0", "--json"),
    ]);
    expect(parsed(ok).findings).toEqual([]);
    expect(readdirSync(dir).sort()).toEqual(["report-01.png", "report-2.png", "report-chart-2.png", "report-summary-01.png"]);
    expect(parsed(bad).findings.map((f: any) => f.message)).toEqual([`page 1: p "A line that its box cuts" is cut by div.cut`, `page 1: div.shut "Folded away" is cut by div.shut`, `page 1: p.half "Half size" renders at 6.0pt, under 7pt`]);
    expect(parsed(wrapped).findings.map((f: any) => f.message)).toEqual([`page 1: p "A line that its box cuts" is cut by div.cut`, `page 1: p "A line a scaled box holds" is cut by div`, `page 1: p.half "Half size" renders at 6.0pt, under 7pt`]);
  }, 60000);

  test.concurrent("fi draws from a folder with # and % in its name, and serves nothing outside it", async () => {
    const dir = resolve(temp, "50% off #1"), kit = resolve(root, "skills/web-graphics/kit");
    cpSync(kit, dir, { recursive: true });
    file("outside.ts", "export const leaked = true;\n");
    // The page asks for each and puts the ones it was given in the name of the icon. Only the first may be served.
    const outside = ["../outside", "./%2e%2e/outside.ts", "./..%2foutside.ts", "./..%5coutside.ts", "/@fs/%2e%2e%2foutside.ts", "/@fs" + encodeURI(resolve(temp, "outside.ts"))];
    writeFileSync(resolve(dir, "probe.ts"), `const served = ${JSON.stringify(["./fun", ...outside])}.map(path => { const r = new XMLHttpRequest(); r.open('GET', new URL(path, import.meta.url), false); r.send(); return r.status === 200 })
export const probe = { name: 'served ' + served, frames: 2, layers: [] }\n`);
    const check = (...args: string[]) => node([script("web-graphics", "fi.mjs"), "check", ...args], dir);
    const [icons, probe] = await Promise.all([check("icons.ts", "coins"), check("probe.ts")]);
    expect([icons.code, icons.err, icons.out]).toEqual([0, "", "ok   coins\nfi: 1 icons pass\n"]);
    expect([probe.code, probe.err, probe.out]).toEqual([0, "", `ok   served true${",false".repeat(outside.length)}\nfi: 1 icons pass\n`]);
  }, 60000);

  test.concurrent("fi says why an icons file did not load", async () => {
    const dir = resolve(temp, "broken-kit");
    mkdirSync(dir);
    writeFileSync(resolve(dir, "fun.ts"), "export const PALETTES = {};\n");
    writeFileSync(resolve(dir, "icons.ts"), `import { rect } from './missing'\nexport const x = rect\n`);
    const r = await run("web-graphics", "fi.mjs", "check", resolve(dir, "icons.ts"));
    expect(r.code).toBe(1);
    expect(r.err).toContain("the icons module failed: no module");
  }, 60000);
});
