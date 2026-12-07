// No removal of a folder in this job walks a link (the owner's rulings after the runner's first run, 2;
// MACHINE.md rule 8). Every script and test of the bundle job that removes a folder does it through
// service/test/lib/links.mjs (removeFolder: links listed without being walked, each removed alone,
// then the folder); none calls fs.rmSync with `recursive`, `rm -r`, `rmdir /s` or Remove-Item -Recurse
// on its own. The removals of the hooks (RMDir in hooks.nsh) are read by b00-hooks-read; Rust's
// std::fs::remove_dir_all, which takes a link as a link, by the cargo check rr2_.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { DESKTOP, read } from '../lib.mjs';

/** The bundle job's own scripts and tests (desktop/bundle, its scripts, the service's test libs). */
function files() {
  const out = [];
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      if (n === 'node_modules' || n === 'out') continue;
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(mjs|ps1)$/.test(n)) out.push(p);
    }
  };
  walk(join(DESKTOP, 'bundle'));
  walk(join(DESKTOP, 'service', 'test', 'lib'));
  for (const f of ['build.mjs', 'build-update-pair.mjs', 'runner-guard.cjs', 'pair-template.mjs']) out.push(join(DESKTOP, 'scripts', f));
  return out;
}

const WALKERS = [
  /rmSync\(.*recursive:\s*true/,
  /\brm\s+-[a-zA-Z]*r/,
  /rmdir\s*['",]?\s*['"]?\/s/i,
  /Remove-Item[^\n]*-Recurse/i,
];

test('no folder removal of the bundle job walks a link: each goes through links.mjs', () => {
  const bad = [];
  for (const f of files()) {
    const rel = relative(DESKTOP, f).replace(/\\/g, '/');
    if (rel === 'service/test/lib/links.mjs' || rel === 'bundle/test/b00-removals.test.mjs') continue;
    read(f).split(/\r?\n/).forEach((l, i) => {
      // a comment, or a plant's text (plant.mjs's find and put: data, not a removal)
      if (/^\s*(\/\/|#|\*|find:|put:)/.test(l)) return;
      if (WALKERS.some((w) => w.test(l))) bad.push(`${rel}:${i + 1}: ${l.trim().slice(0, 110)}`);
    });
  }
  assert.deepEqual(bad, [], 'a removal that could walk a link');
});
