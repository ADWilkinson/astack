// Reads the brand tokens out of a DESIGN.md (YAML front matter), a tokens .json or a .css file: its colours and its faces.
import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";

export const GENERIC = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-sans-serif", "ui-serif",
  "ui-monospace", "ui-rounded", "math", "emoji", "fangsong", "-apple-system", "blinkmacsystemfont", "inherit", "initial"]);
// How a DESIGN.md that has no fontFamily entries names a face (`text: Inter`), and what those keys hold when it is not one.
const FACE_KEY = /^(?:font|face|display|headings?|headline|titles?|body|text|base|ui|sans|serif|mono|code)$/i;
const STYLE = /^(?:none|thin|light|regular|normal|medium|semibold|bold|black|tight|uppercase|sentence)$/i;
const SIZE = /^-?[\d.]+[a-z%]*$/i;
// Names a face without saying which: `{fonts.body}`, `*body`, `Inter and Georgia`.
const UNCLEAR = /^(?:var\(|[{*&$])|\s(?:and|or|[&+/|])\s+["']?\p{Lu}/u;

export const lead = family => (family.split(",").map(f => f.trim().replace(/^["']+|["']+$/g, "")).find(Boolean) ?? "");
// "Futura 700", "Futura (headings only)" and "Futura for headings" name Futura.
const plain = face => face.replace(/(?:\s+(?:\(|[1-9]00\b|[—–@-]\s|\p{Ll})|;).*$/u, "");

// The font stacks in a typography block: its fontFamily entries and its plain ones (`text: Inter`). Plain entries hold
// other things too (`numerals: tabular`), so without a fontFamily it takes a clear face to start the font check. Once
// there is one, any other that could be a face counts, because half a list would fail a sound page.
function typographyStacks(block) {
  const entries = block.replace(/[ \t]+#.*$/gm, "").replace(/:[ \t]*[>|][-+]?[ \t]*\n[ \t]+/g, ": ")
    .replace(/:[ \t]*\n((?:[ \t]*-[ \t]+[^:\n]+(?:\n|$))+)/g, (_, items) => `: ${items.trim().split(/\s*\n\s*/).map(item => item.replace(/^-\s+/, "")).join(", ")}\n`)
    .replace(/\{([^{}\n]*:[^{}\n]*)\}/g, (_, map) => `\n  ${map.split(/,(?=\s*["']?[\w-]+["']?\s*:)/).map(pair => pair.trim()).join("\n  ")}`);
  const all = [...entries.matchAll(/^[ \t]+["']?([\w-]+)["']?:[ \t]+(\S.*)$/gm)]
    .map(([, key, value]) => [key, value.replace(/^\[\s*|\s*\]$/g, "").trim()]).filter(([key]) => !/avoid|never|banned|forbid|reject|^(?:do-?)?not(?:-|$)/i.test(key));
  const families = all.filter(([key]) => /family/i.test(key));
  const isFace = ([key, stack]) => {
    const face = lead(stack).replace(/\s+(?:\(.*|[1-9]00\b.*)$/, ""), generic = GENERIC.has(stack.split(",").at(-1).replace(/["']/g, "").trim().toLowerCase());
    return /^\p{L}/u.test(face) && !GENERIC.has(face.toLowerCase()) && !STYLE.test(face) && !/^(?:title|sentence|all|small|extra|semi|left|balanced)[\s-]/i.test(face) && !/\s\p{Ll}/u.test(face)
      && (generic || ((FACE_KEY.test(key) || /^["']/.test(stack)) && /^\p{Lu}/u.test(face) && !/\d(?:px|rem|em|pt|%)/.test(stack)));
  };
  const rest = families.length ? all.filter(isFace) : all.some(isFace) ? all.filter(([key, stack]) => FACE_KEY.test(key) || /\p{Lu}/u.test(stack)) : [];
  // `usage: Display / Hero` is a note, not a face that could not be read.
  return [...families, ...rest.filter(([key, stack]) => FACE_KEY.test(key) || !UNCLEAR.test(lead(stack)))].map(([, stack]) => stack);
}

// What a variable stands for: its definition in the same file. The fallback beside it is a brand face only when the
// variable is named after it, as in var(--font-geist, "Geist"); any other shows when the brand face did not load.
function resolved(stack, source) {
  const letters = text => text.toLowerCase().replace(/[^\p{L}\d]/gu, "");
  for (let i = 0; i < 5; i++) {
    const [, name, fallback] = /^\s*["']?var\(\s*(--[\w-]+)\s*(?:,([^)]+))?/.exec(stack) ?? [];
    const face = letters(lead(fallback ?? ""));
    const next = name && (new RegExp(`${name}\\s*:\\s*([^;}\\n]+)`).exec(source)?.[1] ?? (face && letters(name).includes(face) ? fallback : null));
    if (!next) break;
    stack = next;
  }
  return stack;
}

// Brand tokens: the colours written in the token source, and the lead face of each font stack.
export function readDesign(file) {
  if (!existsSync(file)) throw new Error(`--design not found: ${file}`);
  const text = readFileSync(file, "utf8").replace(/\r\n/g, "\n").replace(/\\"/g, "'"), css = extname(file).toLowerCase() === ".css";
  const raw = css ? text.replace(/\/\*[^]*?\*\//g, "") : text;
  const fm = /^---\n([\s\S]*?)\n---/.exec(raw);
  const source = extname(file).toLowerCase() === ".md" ? (fm ? fm[1] : "") : raw;
  const colors = [...new Set([...source.matchAll(/#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|color)\([^()]*\)/gi)].map(m => m[0].toLowerCase()))];
  const typo = /(?:^|\n)typography:.*\n((?:(?:[ \t].*|#.*)?\n|[ \t].*$)*)/.exec(source);
  const stacks = typo ? typographyStacks(typo[1]) : [];
  for (const m of source.matchAll(/(?:font-family|--font(?!-(?:size|weight|style|feature|variation|line|leading|tracking|letter))[\w-]*)\s*:\s*([^;}\n]+)/gi)) stacks.push(m[1]);
  for (const m of source.matchAll(/"(?:fontFamily|family|font)"\s*:\s*\[?\s*"([^"]+)"/g)) stacks.push(m[1]);
  const fonts = new Set();
  let unclear = false;
  for (const stack of stacks) {
    const f = lead(resolved(stack, source));
    if (!f || GENERIC.has(f.toLowerCase()) || STYLE.test(f) || SIZE.test(f)) continue;
    if (UNCLEAR.test(f)) unclear = true;
    else fonts.add(f).add(plain(f));
  }
  if (unclear) fonts.clear();
  if (!colors.length && !fonts.size) throw new Error(`--design has no colour or font tokens: ${file}`);
  return { colors, fonts: [...fonts] };
}
