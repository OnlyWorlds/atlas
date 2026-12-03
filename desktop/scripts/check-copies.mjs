// P8c and §9.9: every copied spec is its original, top-level line by top-level
// line, but for the one root call (`.opfsRoot(` in the original, `.grantRoot(`
// in the copy). `beforeEach` blocks and helpers are top-level lines too, so they
// are checked under the same rule. Exit 1 on any difference.
//
//   node desktop/scripts/check-copies.mjs          check
//   node desktop/scripts/check-copies.mjs --write  (re)make the copies from the originals
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..', '..');
const ts = createRequire(join(repo, 'package.json'))('typescript');

export const PAIRS = [
  { original: 'tests/e2e/folder-conformance.spec.ts', copy: 'desktop/suite/copied/folder-conformance.spec.ts', tests: 4 },
  { original: 'tests/e2e/folder-store-fs.spec.ts', copy: 'desktop/suite/copied/folder-store-fs.spec.ts', tests: 30 },
];
const FROM = '.opfsRoot(';
const TO = '.grantRoot(';

function topLevel(text, file) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  return sf.statements.map(s => s.getFullText(sf));
}
function countTests(lines) {
  return lines.filter(l => /^\s*(\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*test(\.(only|skip|fixme))?\(/.test(l)).length;
}

const write = process.argv.includes('--write');
let bad = 0;
for (const p of PAIRS) {
  const orig = readFileSync(join(repo, p.original), 'utf8');
  if (write) writeFileSync(join(repo, p.copy), orig.split(FROM).join(TO));
  const copy = readFileSync(join(repo, p.copy), 'utf8');
  const a = topLevel(orig, p.original);
  const b = topLevel(copy, p.copy);
  const calls = orig.split(FROM).length - 1;
  const problems = [];
  if (a.length !== b.length) problems.push(`top-level lines: original ${a.length}, copy ${b.length}`);
  let swapped = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const want = a[i].split(FROM).join(TO);
    if (b[i] !== want) problems.push(`top-level line ${i + 1} differs: ${JSON.stringify(a[i].trim().slice(0, 80))}`);
    if (a[i].includes(FROM)) swapped++;
  }
  if (copy.includes(FROM)) problems.push('the copy still calls opfsRoot');
  if (copy !== orig.split(FROM).join(TO)) problems.push('the files differ outside their top-level lines (comments or end of file)');
  const tests = countTests(b);
  if (tests !== p.tests) problems.push(`tests: wanted ${p.tests}, found ${tests}`);
  console.log(`${p.copy}: ${b.length} top-level lines, ${tests} tests, ${calls} root calls swapped in ${swapped} lines${problems.length ? '' : ', equal but for the root call'}`);
  for (const x of problems) console.log('  DIFFERENT: ' + x);
  bad += problems.length;
}
process.exit(bad ? 1 : 0);
