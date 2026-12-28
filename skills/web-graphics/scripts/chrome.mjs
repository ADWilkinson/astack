// Start headless Chrome and drive its tabs over the DevTools Protocol. The
// scripts beside this file that need a browser import it; it is not a command.
// Dependency-free. Requires Node 22+ (global WebSocket).
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const WINDOWS = process.platform === "win32";
const BROWSERS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
  "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser",
  "/opt/pw-browsers/chromium",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
];
// The scripts open pages other people wrote, so the sandbox only comes off when the person running them says so.
const NO_SANDBOX = "Chrome will not start with its sandbox here. Run as a user other than root, or set SHOOT_CHROME_FLAGS=--no-sandbox if you trust the pages";
const START_MS = 30000, LOAD_MS = 20000, CALL_MS = 60000;

export const sleep = ms => new Promise(r => setTimeout(r, ms));

// What to open: a URL, a local file, or a bare host such as localhost:3000.
export function pageUrl(value) {
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(value)) return value;
  if (existsSync(value)) return pathToFileURL(resolve(value)).href;
  const [, file, query] = /^([^?#]*)([^]*)$/.exec(value);
  if (statSync(file, { throwIfNoEntry: false })?.isFile()) return pathToFileURL(resolve(file)).href + query;
  const host = /^(?:localhost|[\w.-]+:\d+)(?:[:/?#]|$)/.test(value)
    || (/^[\w-]+(?:\.[\w-]+)+(?:[/?#]|$)/.test(value) && !/\.(?:html?|svg|xhtml)$/i.test(value));
  if (host) return `http://${value}`;
  throw new Error(`File not found: ${value}`);
}

export function findChrome() {
  if (typeof WebSocket === "undefined") throw new Error(`Needs Node 22 or later; this is ${process.versions.node}`);
  const chosen = process.env.CHROME_PATH;
  if (chosen) {
    if (statSync(chosen, { throwIfNoEntry: false })?.isFile()) return chosen;
    throw new Error(`CHROME_PATH is not a browser binary: ${chosen}`);
  }
  const found = BROWSERS.find(path => existsSync(path));
  if (!found) throw new Error("No Chrome/Chromium found. Set CHROME_PATH to a Chromium-based browser binary.");
  return found;
}

// Runs inside a page: any CSS colour as the sRGB bytes it paints, and its alpha from 0 to 1. oklch(), lab() and
// color-mix() have no hex of their own, so the pixel is read, without the alpha that would round a faint colour away.
export function rgba(value) {
  const plain = /^rgba?\(([\d., ]+)\)$/.exec(value);
  if (plain) { const [r, g, b, a = 1] = plain[1].split(/[ ,]+/).map(Number); return [r, g, b, a]; }
  const slash = /\s*\/\s*([\d.]+)(%?)\s*\)$/.exec(value), hex = /^#(?:([\da-f]{3})([\da-f])|([\da-f]{6})([\da-f]{2}))$/i.exec(value);
  const opaque = slash ? `${value.slice(0, slash.index)})` : hex ? `#${hex[1] ?? hex[3]}` : value;
  const ctx = rgba.ctx ??= document.createElementNS("http://www.w3.org/1999/xhtml", "canvas").getContext("2d", { willReadFrequently: true });
  ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = "rgba(0,0,0,0)"; ctx.fillStyle = opaque; ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  return [r, g, b, slash ? Number(slash[1]) / (slash[2] ? 100 : 1) : hex ? parseInt((hex[2] ?? hex[4]).padStart(2, hex[2] ?? "0"), 16) / 255 : a / 255];
}

// `name` labels the temp profile; `exitCode` is how the script ends when it is interrupted.
export async function launch({ name, exitCode = 1, flags = [] }) {
  const path = findChrome();
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(signal, () => process.exit(exitCode));
  // Headless Chrome occasionally dies during startup on busy CI runners; one retry
  // with a fresh profile clears it without hiding a real failure.
  try { return await start(path, name, flags); }
  catch (first) { await sleep(1000); try { return await start(path, name, flags); } catch { throw first; } }
}

async function start(path, name, flags) {
  const profile = mkdtempSync(join(tmpdir(), `${name}-`));
  // On Linux Chrome drops folders in the temp directory that a killed browser leaves behind, so they go in the profile.
  // One holds its lock, a socket, whose whole path has to fit in 108 bytes.
  const env = process.platform === "linux" && profile.length < 60 ? { ...process.env, TMPDIR: profile } : process.env;
  const chrome = spawn(path, [
    // Without the mock keychain, macOS opens a "Keychain Not Found" dialog when HOME has no login keychain.
    "--headless=new", "--use-mock-keychain", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
    "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--mute-audio",
    "--disable-extensions", "--disable-background-networking", ...flags,
    ...(process.env.SHOOT_CHROME_FLAGS ?? "").split(/\s+/).filter(Boolean),
    "about:blank",
  ], { env, stdio: ["ignore", "ignore", "pipe"], detached: !WINDOWS });
  let stderr = "";
  chrome.stderr.on("data", d => { stderr = (stderr + d).slice(-2000); });
  const ended = new Promise(r => { chrome.once("exit", r); chrome.once("error", r); });
  // Chrome's helpers (crashpad, zygote) outlive the main process and keep writing the profile, so end the whole group.
  const kill = () => { try { process.kill(WINDOWS ? chrome.pid : -chrome.pid, "SIGKILL"); } catch { /* already gone */ } };
  // Best effort: a leftover temp profile must never fail the check itself.
  const remove = () => {
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
    catch (e) { process.stderr.write(`warning: could not remove ${profile}: ${e.code ?? e.message}\n`); }
  };
  // However the script ends, even while Chrome is still starting, neither the browser nor its profile stays behind.
  const abandon = () => { kill(); remove(); };
  process.once("exit", abandon);
  const close = async () => {
    kill();
    await Promise.race([ended, new Promise(r => setTimeout(r, 3000).unref())]);
    // A helper in a session of its own (crash reporter, updater) can outlive the group, and its copy of this pipe would keep Node running.
    chrome.stderr.destroy();
    remove();
    process.off("exit", abandon);
  };
  try {
    const port = await new Promise((ok, fail) => {
      const file = join(profile, "DevToolsActivePort");
      const done = (settle, value) => { clearInterval(poll); clearTimeout(timer); settle(value); };
      const poll = setInterval(() => {
        const found = existsSync(file) && Number(readFileSync(file, "utf8").split("\n")[0]);
        if (found) done(ok, found);
      }, 50);
      const timer = setTimeout(() => done(fail, new Error("Chrome did not expose a DevTools port")), START_MS);
      chrome.once("error", e => done(fail, new Error(`Could not start ${path}: ${e.message}`)));
      chrome.once("exit", code => done(fail, new Error(`Chrome exited (${code})${stderr.trim() ? `: ${stderr.trim().split("\n").slice(-3).join(" | ")}` : ""}${/sandbox/i.test(stderr) ? `. ${NO_SANDBOX}` : ""}`)));
    });
    return { close, page: () => openTab(port) };
  } catch (e) { await close(); throw e; }
}

// A new tab. `issues` collects what the page reported; `send` is the raw protocol.
async function openTab(port) {
  const tab = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT", signal: AbortSignal.timeout(START_MS) })).json();
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { socket.onopen = ok; socket.onerror = () => fail(new Error("Could not connect to Chrome")); });

  // A crashed browser or a call that never returns must end the run, not hang it.
  const pending = new Map();
  let id = 0, lost, drop;
  const gone = new Promise((_, fail) => { drop = fail; });
  gone.catch(() => {});
  socket.onclose = () => {
    lost = new Error("browser connection closed");
    for (const call of pending.values()) call.fail(lost);
    pending.clear(); drop(lost);
  };
  const send = (method, params = {}) => new Promise((ok, fail) => {
    if (lost) { fail(lost); return; }
    const n = ++id;
    const timer = setTimeout(() => { pending.delete(n); fail(new Error(`${method} timed out`)); }, CALL_MS);
    pending.set(n, { ok: v => { clearTimeout(timer); ok(v); }, fail: e => { clearTimeout(timer); fail(e); } });
    socket.send(JSON.stringify({ id: n, method, params }));
  });

  const issues = { console: [], requests: [] }, urls = new Map();
  // Browsers ask for /favicon.ico unprompted, so a missing one is not a fault in the page.
  const favicon = url => /\/favicon\.ico(?:\?|$)/.test(url ?? "");
  const listeners = [({ method, params: p }) => {
    if (method === "Page.javascriptDialogOpening") {
      // alert() and its relatives stop the page until someone answers.
      issues.console.push(`${p.type} dialog: ${p.message}`.slice(0, 200));
      send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
    }
    if (method === "Runtime.exceptionThrown") issues.console.push(p.exceptionDetails?.exception?.description?.split("\n")[0] ?? "exception");
    if (method === "Runtime.consoleAPICalled" && p.type === "error") issues.console.push(p.args.map(a => a.value ?? a.description ?? "").join(" ").slice(0, 200));
    if (method === "Network.requestWillBeSent") urls.set(p.requestId, p.request.url);
    if (method === "Network.loadingFailed" && !p.canceled && !favicon(urls.get(p.requestId))) issues.requests.push(`${p.errorText} ${urls.get(p.requestId) ?? ""}`.trim());
    if (method === "Network.responseReceived" && p.response.status >= 400 && !favicon(p.response.url)) issues.requests.push(`${p.response.status} ${p.response.url}`);
  }];
  socket.onmessage = e => {
    const msg = JSON.parse(e.data), call = pending.get(msg.id);
    if (call) { pending.delete(msg.id); msg.error ? call.fail(new Error(msg.error.message)) : call.ok(msg.result); }
    else if (msg.method) for (const listen of [...listeners]) listen(msg);
  };

  // Load a URL and wait for its load event. `late` means it had not finished after 20 seconds, and `status` and `type`
  // are the HTTP status and MIME type of the page itself, not of a frame inside it; what they are worth is for the caller.
  const open = async url => {
    const main = (await send("Page.getFrameTree")).frameTree.frame.id;
    let status = 0, type = "", timer;
    const loaded = new Promise(r => listeners.push(({ method, params: p }) => {
      if (method === "Network.responseReceived" && p.type === "Document" && p.frameId === main) ({ status, mimeType: type } = p.response);
      if (method === "Page.loadEventFired") r(false);
    }));
    const nav = await send("Page.navigate", { url });
    if (nav.errorText) throw new Error(`navigation failed: ${nav.errorText} ${url}`);
    const late = await Promise.race([loaded, gone, new Promise(r => { timer = setTimeout(r, LOAD_MS, true); })]).finally(() => clearTimeout(timer));
    return { late, status, type };
  };
  const evaluate = async expression => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] ?? r.exceptionDetails.text);
    return r.result.value;
  };
  // document.fonts.ready waits for the load event too, so only ask once the page has loaded.
  const fontsReady = () => evaluate("document.fonts ? document.fonts.ready.then(() => true) : true");
  const screenshot = async (params = { format: "png" }) => Buffer.from((await send("Page.captureScreenshot", params)).data, "base64");

  for (const domain of ["Page", "Runtime", "Network"]) await send(`${domain}.enable`);
  return { send, issues, open, evaluate, fontsReady, screenshot, close: () => socket.close() };
}
