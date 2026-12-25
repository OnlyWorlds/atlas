/**
 * Reads a build's licenses.txt and expects in it what Atlas is known to be made with: a list that
 * lost one of these lost it for a reason nobody looked at. Run on every pull request, after the build.
 *
 *   node scripts/check-licenses.mjs [dist]
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const file = join(process.argv[2] ?? 'dist', 'licenses.txt');
if (!existsSync(file)) {
  console.error(`${file}: there is none. The build writes it (licensesPlugin, vite.config.ts).`);
  process.exit(1);
}
const text = readFileSync(file, 'utf8');
/** What must be there: a name in the list, and words of its own licence further down. */
const WANT = [
  ['leaflet', 'Volodymyr Agafonkin'],
  ['prosemirror-view', 'Marijn Haverbeke'],
  ['@tiptap/core', 'Tiptap GmbH'],
  ['fflate', 'Arjun Barrett'],
  ['Lato', 'Reserved Font Name "Lato"'],
  ['material-symbols', 'Apache License'],
  ['workbox-core', 'Google LLC'],
  ['idb', 'Jake Archibald'],
];
const list = text.slice(0, text.indexOf('='.repeat(80)));
const missing = WANT.filter(([name, words]) => !list.split('\n').some((l) => l.startsWith(`  ${name} `)) || !text.includes(words));
if (/\r/.test(text)) missing.push(['one kind of line ending', '']);
for (const [name] of missing) console.error(`${file}: ${name} is missing`);
if (missing.length) process.exit(1);
console.log(`${file}: ${list.split('\n').filter((l) => l.startsWith('  ')).length} packages and fonts, each of the ${WANT.length} looked for among them`);
