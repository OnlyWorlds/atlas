// P11 (b): every string literal in a shell build's bundle that holds a word of
// P11's list, each judged against `desktop/measurements/browser-words-judged.json`.
//
//   node desktop/scripts/browser-words.mjs [test|shipped] [--list]
//
// The literals are read with TypeScript's own scanner from every .js file the
// build left in desktop/out/web-<kind>/assets (and the HTML pages beside them):
// string literals, template pieces and the text of JSX-free HTML strings. A hit
// is the literal's text. Each hit must match one judgment (by an exact text or a
// regular expression), and every judgment says why the hit is not a browser
// word for where the app runs: `replaced` is never a judgment, since a replaced
// sentence is no longer in the bundle as a hit. A hit no judgment matches is red.
// With --list, every hit is printed with its file, judged or not.
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const DESKTOP = join(here, '..');
const REPO = join(DESKTOP, '..');
const ts = createRequire(join(REPO, 'package.json'))('typescript');

/** P11's list, as words. "tab" is a whole word (tabs, tabbed); "site" too (website is not "site"). */
export const LIST = /\b(browsers?|browser's|tabs?|tabbed|address bar|site|sites|site's|site data|web ?pages?|private (browsing|window)|install(ed|s|ing)?|allow prompt|chrome|edge|firefox|safari|brave|webview2?)\b/i;

const kind = process.argv[2] === 'shipped' ? 'shipped' : 'test';
const LISTING = process.argv.includes('--list');
const dirArg = process.argv.indexOf('--dir');
const dir = dirArg > 0 ? process.argv[dirArg + 1] : join(DESKTOP, 'out', `web-${kind}`);
if (!existsSync(dir)) { console.error(`no build at ${dir}`); process.exit(2); }

function literals(text, file) {
  const out = [];
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const visit = (n) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) out.push(n.text);
    else if (ts.isTemplateExpression(n)) {
      // the whole template, with each substitution shown as ${…}, so a sentence is read whole
      out.push(n.head.text + n.templateSpans.map(s => '${…}' + s.literal.text).join(''));
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/**
 * What a person can read of a piece of an HTML template: its text, and the
 * attributes a person meets (title, aria-label, placeholder, alt). Tag names,
 * classes, data-* values and other attributes are code. A piece with no tag is
 * read whole. A CSS selector (starts with `.`, `#` or `[` and holds no space
 * between words) is code.
 */
function shown(piece) {
  if (/^\s*[.#\[][\w-]/.test(piece) && !/\s[a-z]+\s[a-z]+\s/i.test(piece)) return '';
  if (!/<\/?[a-z]/i.test(piece) && !/^\s*[a-z-]+="/.test(piece)) return piece;
  const keep = [];
  for (const m of piece.matchAll(/(?<![\w-])(?:title|aria-label|placeholder|alt)="([^"]*)"/gi)) keep.push(m[1]);
  // attributes and tags out; a tag cut by the line split is out too
  const text = piece.replace(/<[^>]*>?/g, ' ').replace(/^[^<]*?>/, ' ').replace(/\s+/g, ' ');
  return [text, ...keep].join(' | ');
}

const files = [];
for (const f of readdirSync(join(dir, 'assets'))) if (f.endsWith('.js')) files.push(join('assets', f));
for (const f of readdirSync(dir)) if (f.endsWith('.js')) files.push(f);

const judgedFile = join(DESKTOP, 'measurements', 'browser-words-judged.json');
const judged = existsSync(judgedFile) ? JSON.parse(readFileSync(judgedFile, 'utf8')) : { judgments: [] };
const rules = judged.judgments.map(j => ({ ...j, re: j.match ? new RegExp(j.match, j.flags ?? '') : null, hits: 0 }));

const hits = [];
for (const f of files) {
  const text = readFileSync(join(dir, f), 'utf8');
  for (const lit of literals(text, f)) {
    // one literal can hold many sentences (an HTML template): each line of it is judged apart
    for (const piece of lit.split(/\n/)) {
      const t = shown(piece).trim();
      if (!t || !LIST.test(t)) continue;
      const rule = rules.find(r => (r.text !== undefined && r.text === t) || (r.re && r.re.test(t)) || (r.file && f.includes(r.file)));
      if (rule) rule.hits++;
      hits.push({ file: f.replace(/\\/g, '/'), text: t, judged: rule ? rule.as : null, rule: rule ? rule.id : null });
    }
  }
}

const red = hits.filter(h => !h.judged);
const byAs = {};
for (const h of hits) if (h.judged) byAs[h.judged] = (byAs[h.judged] ?? 0) + 1;
if (LISTING) for (const h of hits) console.log(`${h.judged ? h.judged.padEnd(12) : 'RED'.padEnd(12)} ${h.file}  ${JSON.stringify(h.text.slice(0, 220))}`);
const unused = rules.filter(r => r.hits === 0).map(r => r.id);
writeFileSync(join(DESKTOP, 'out', `browser-words-${kind}.json`), JSON.stringify({ kind, hits, unused }, null, 2));
console.log(`${kind}: ${files.length} files, ${hits.length} literals hold a word of P11's list; ${hits.length - red.length} judged (${Object.entries(byAs).map(([k, v]) => `${k} ${v}`).join(', ')}), ${red.length} not judged`);
if (unused.length) console.log(`judgments that matched nothing: ${unused.join(', ')}`);
for (const h of red.slice(0, 400)) console.log(`  RED ${h.file}: ${JSON.stringify(h.text.slice(0, 200))}`);
process.exit(red.length ? 1 : 0);
