// Round B's W, listed for the report: every place under src/ that reads its sentence
// from src/core/app-words.ts, by file and line, with its key, and every key the file
// holds that no place reads (a fault of the list). The shell's own sentences
// (desktop/src-tauri/src/words.rs) are listed after them.
//   node desktop/scripts/words-places.mjs [--md]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { DESKTOP, REPO } from './build.mjs';

const src = join(REPO, 'src');
const files = [];
const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith('.ts')) files.push(p); } };
walk(src);
const words = readFileSync(join(src, 'core', 'app-words.ts'), 'utf8');
const keys = [...words.matchAll(/^ {2}'([\w.]+)':/gm)].map(m => m[1]);
const used = new Map();
const places = [];
for (const f of files) {
  if (f.endsWith(join('core', 'app-words.ts'))) continue;
  const lines = readFileSync(f, 'utf8').split(/\r?\n/);
  lines.forEach((l, i) => {
    for (const m of l.matchAll(/appWords\(\s*(?:'([\w.]+)'|(.*))/g)) {
      // a key chosen in place (a ternary between two keys): every key of the file named on the line
      const found = m[1] ? [m[1]] : [...m[2].matchAll(/'([\w.]+)'/g)].map(x => x[1]).filter(k => keys.includes(k));
      for (const k of found) {
        places.push({ file: relative(REPO, f).split(sep).join('/'), line: i + 1, key: k });
        used.set(k, (used.get(k) ?? 0) + 1);
      }
    }
  });
}
places.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
const unused = keys.filter(k => !used.has(k));
const unknown = [...used.keys()].filter(k => !keys.includes(k));
const shell = [...readFileSync(join(DESKTOP, 'src-tauri', 'src', 'words.rs'), 'utf8').matchAll(/pub (?:const|fn) (\w+)/g)].map(m => m[1]);
if (process.argv.includes('--md')) {
  const byFile = new Map();
  for (const p of places) { if (!byFile.has(p.file)) byFile.set(p.file, []); byFile.get(p.file).push(`${p.line} \`${p.key}\``); }
  for (const [f, list] of byFile) console.log(`- \`${f}\`: ${list.join(', ')}`);
  console.log(`\n${places.length} places in ${byFile.size} files read ${used.size} of the file's ${keys.length} keys.${unused.length ? ` Keys no place reads: ${unused.join(', ')}.` : ''}${unknown.length ? ` Keys read but not in the file: ${unknown.join(', ')}.` : ''}`);
  console.log(`\nThe shell's own (desktop/src-tauri/src/words.rs): ${shell.map(s => '`' + s + '`').join(', ')}.`);
} else {
  for (const p of places) console.log(`${p.file}:${p.line}  ${p.key}`);
  console.log(`${places.length} places, ${used.size} keys used of ${keys.length}; unused: ${unused.join(', ') || 'none'}; unknown: ${unknown.join(', ') || 'none'}`);
}
process.exit(unknown.length ? 1 : 0);
