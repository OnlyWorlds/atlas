// The guard comes before the first write (the bundle job, §8.6; gate 1, A-M1). Every file that writes
// machine state (a registry value, an installer or an uninstaller, a user, an access list, the sign-in
// Path, a start of an installed or shipped app) is read in order: each such write has the guard
// (`runnerOnly()`) before it in its own block, or at the file's top level before that block (for the
// install rows, the import of runner/lib.mjs, which takes the guard as it loads).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { DESKTOP, read } from '../lib.mjs';

const WRITE = /New-Item(Property)?\b|Set-ItemProperty|\breg(\.exe)?['"], \['add|runInstaller\(|installN\(|\buninstall\(|New-LocalUser|'icacls'|mklink|SetEnvironmentVariable|spawn\((exe|INSTALLED|APP|join\(OUT|join\(install)/;
const BLOCK = /^(test(\.\w+)?\(|(export )?(async )?function\b|(export )?const \w+ = (async )?(\(|function)|beforeEach\(|afterEach\(|before\(|after\()/;
const GUARD = /runnerOnly\(\)/;
// the runner lib, as a row imports it (on one line or the last line of several): './lib.mjs' from
// bundle/runner/, '../lib.mjs' from bundle/runner/elevated/
const libImport = (rel) => new RegExp(`from '${rel.includes('/elevated/') ? '\.\./' : '\./'}lib\.mjs';$`);

function guarded() {
  const files = [join(DESKTOP, 'suite', 'shipped', 'absence.spec.ts'), join(DESKTOP, 'suite', 'shipped', 'update.spec.ts')];
  const runner = join(DESKTOP, 'bundle', 'runner');
  for (const f of readdirSync(runner)) if (f.endsWith('.mjs')) files.push(join(runner, f));
  for (const f of readdirSync(join(runner, 'elevated'))) if (f.endsWith('.mjs')) files.push(join(runner, 'elevated', f));
  return files;
}

/** The writes in a file not preceded by the guard, as `<line>: <text>`. */
export function unguarded(text, isRunnerRow, rel = '') {
  const lines = text.split(/\r?\n/);
  let topGuard = Infinity; // the line from which the whole file is guarded
  lines.forEach((l, i) => {
    if (i < topGuard && (/^runnerOnly\(\);/.test(l) || (isRunnerRow && libImport(rel).test(l)))) topGuard = i;
  });
  const bad = [];
  lines.forEach((l, i) => {
    if (!WRITE.test(l) || /^\s*(\/\/|\*)/.test(l)) return;
    let start = i;
    while (start > 0 && !BLOCK.test(lines[start])) start -= 1;
    if (topGuard < start) return;
    if (lines.slice(start, i + 1).some((x, k) => GUARD.test(x) && (start + k < i || x.indexOf('runnerOnly()') < x.search(WRITE)))) return;
    bad.push(`${i + 1}: ${l.trim().slice(0, 120)}`);
  });
  return bad;
}

test('A-M1: in every file that writes machine state, the guard comes before the first write', () => {
  const problems = [];
  for (const f of guarded()) {
    const rel = relative(DESKTOP, f).replace(/\\/g, '/');
    const isRow = rel.startsWith('bundle/runner/') && rel !== 'bundle/runner/lib.mjs' && rel !== 'bundle/runner/users.mjs';
    for (const b of unguarded(read(f), isRow, rel)) problems.push(`${rel}:${b}`);
  }
  assert.deepEqual(problems, [], 'a write before the guard');
});
