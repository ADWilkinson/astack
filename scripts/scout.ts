// Reads sources.json and reports only the items not seen before, so a quiet day
// costs no model call. Feeds and sitemaps are fetched directly. X profiles are
// read through the `bird` CLI when AUTH_TOKEN and CT0 are set, and skipped otherwise.
//
//   bun scripts/scout.ts --state <seen.json> --digest <digest.md> [--window-days 7]
//
// The seen file is not written here: the next state goes to <seen.json>.next, and
// the caller moves it into place once the day's work has finished.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export type Item = { id: string; url: string; title: string; text: string; at: number };
type Feed = { id: string; kind: "feed" | "sitemap"; url: string; include?: string };
type Sources = { x: { handle: string; who: string }[]; feeds: Feed[] };
type State = { seen: Record<string, string[]> };

// Ids remembered per source. A source that lists more keeps them all, or the overflow would look new every day.
const KEEP = 600;
const decode = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;|&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, "&");
// Decode first so escaped markup inside a description is stripped with the rest.
export const plain = (s: string, max = 500) => {
  const text = decode(decode(s)).replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max).trimEnd()}...` : text;
};
const tag = (block: string, name: string) => block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"))?.[1] ?? "";
const time = (s: string) => { const t = Date.parse(decode(s).trim()); return Number.isFinite(t) ? t : 0; };

// RSS 2.0 and Atom, by pattern. Enough for the feeds in sources.json; not a general XML parser.
export function parseFeed(xml: string): Item[] {
  const blocks = xml.match(/<(item|entry)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi) ?? [];
  return blocks.map(block => {
    const href = block.match(/<link\b[^>]*\bhref="([^"]+)"[^>]*>/i)?.[1];
    const url = decode(href ?? tag(block, "link")).trim();
    const id = decode(tag(block, "guid") || tag(block, "id")).trim() || url;
    const body = tag(block, "description") || tag(block, "summary") || tag(block, "content") || tag(block, "content:encoded");
    return { id, url, title: plain(tag(block, "title"), 200), text: plain(body), at: time(tag(block, "pubDate") || tag(block, "published") || tag(block, "updated") || tag(block, "dc:date")) };
  }).filter(item => item.id && item.url);
}

export function parseSitemap(xml: string, include?: string): Item[] {
  const wanted = include ? new RegExp(include) : null;
  return (xml.match(/<url>[\s\S]*?<\/url>/gi) ?? []).map(block => {
    const url = decode(tag(block, "loc")).trim();
    const slug = url.replace(/\/$/, "").split("/").pop() ?? url;
    return { id: url, url, title: slug.replace(/-/g, " "), text: "", at: time(tag(block, "lastmod")) };
  }).filter(item => item.url && (!wanted || wanted.test(item.url)));
}

type Post = { id: string; text: string; createdAt?: string; conversationId?: string; inReplyToStatusId?: string; quotedTweet?: { text?: string } };
// Root posts with something to read. Replies, reposts and one-liners are dropped.
export function parsePosts(handle: string, posts: Post[]): Item[] {
  return posts.filter(post => post?.id && typeof post.text === "string" && !post.text.startsWith("RT @") &&
      !post.inReplyToStatusId && (!post.conversationId || post.conversationId === post.id))
    .map(post => {
      const quoted = post.quotedTweet?.text ? ` [quoting: ${plain(post.quotedTweet.text, 300)}]` : "";
      return { id: post.id, url: `https://x.com/${handle}/status/${post.id}`, title: "", text: plain(post.text, 700) + quoted, at: time(post.createdAt ?? "") };
    }).filter(item => item.text.length >= 80);
}

// A source seen before reports everything new, however old, so a gap in the runs loses nothing. Two cases report only
// the recent window: a source seen for the first time, so adding one does not replay its whole archive, and a list cut
// at KEEP, where an old item may only have been forgotten.
export function fresh(items: Item[], seen: string[] | undefined, since: number): Item[] {
  const known = new Set(seen), complete = seen !== undefined && seen.length !== KEEP;
  return items.filter(item => !known.has(item.id) && (complete || item.at >= since));
}

async function fetchText(url: string) {
  const response = await fetch(url, { headers: { "user-agent": "astack-scout (+https://github.com/ADWilkinson/astack)", accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*" }, signal: AbortSignal.timeout(45_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

function birdPosts(handle: string): Post[] {
  const run = Bun.spawnSync(["bird", "user-tweets", handle, "-n", "20", "--json"], { stdout: "pipe", stderr: "pipe", timeout: 90_000 });
  if (run.exitCode !== 0) throw new Error(`bird exited ${run.exitCode}: ${run.stderr.toString().trim().split("\n").pop() ?? ""}`);
  const data = JSON.parse(run.stdout.toString());
  return Array.isArray(data) ? data : data.tweets ?? [];
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const flag = (name: string, fallback?: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
  const root = resolve(import.meta.dir, "..");
  const statePath = resolve(flag("--state", resolve(root, ".scratch/scout/seen.json"))!);
  const digestPath = resolve(flag("--digest", resolve(root, ".scratch/scout/digest.md"))!);
  const since = Date.now() - Number(flag("--window-days", "7")) * 86_400_000;
  const sources: Sources = JSON.parse(readFileSync(resolve(root, "sources.json"), "utf8"));
  const state: State = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : { seen: {} };
  const next: State = { seen: { ...state.seen } };
  const sections: string[] = [];
  const failed: string[] = [];
  const skipped: string[] = [];
  let count = 0;
  const record = (key: string, label: string, items: Item[]) => {
    const found = fresh(items, state.seen[key], since);
    next.seen[key] = [...new Set([...items.map(item => item.id), ...(state.seen[key] ?? [])])].slice(0, Math.max(KEEP, items.length));
    if (!found.length) return;
    count += found.length;
    sections.push(`## ${label}\n\n${found.map(item => `- ${item.title ? `**${item.title}** ` : ""}${item.text}\n  ${item.url}`).join("\n")}`);
  };
  await Promise.all(sources.feeds.map(async feed => {
    try {
      const xml = await fetchText(feed.url);
      record(`feed:${feed.id}`, `${feed.id} (${feed.url})`, feed.kind === "sitemap" ? parseSitemap(xml, feed.include) : parseFeed(xml));
    } catch (error) { failed.push(`${feed.id}: ${(error as Error).message}`); }
  }));
  const canReadX = Boolean(process.env.AUTH_TOKEN && process.env.CT0 && Bun.which("bird"));
  for (const { handle, who } of sources.x) {
    if (!canReadX) { skipped.push(`x:${handle}`); continue; }
    try { record(`x:${handle}`, `${who} (@${handle})`, parsePosts(handle, birdPosts(handle))); }
    catch (error) { failed.push(`x:${handle}: ${(error as Error).message}`); }
  }
  for (const path of [statePath, digestPath]) mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${statePath}.next`, `${JSON.stringify(next)}\n`);
  writeFileSync(digestPath, count ? `# New since the last scan\n\n${sections.sort().join("\n\n")}\n` : "");
  console.log(JSON.stringify({ new: count, sources: sources.feeds.length + sources.x.length, failed, skipped, digest: digestPath, nextState: `${statePath}.next` }));
  // Reading nothing is an outage of this machine, not a quiet day, even when X was skipped rather than tried.
  if (failed.length && failed.length + skipped.length === sources.feeds.length + sources.x.length) process.exitCode = 1;
}
