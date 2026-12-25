// The licences the app carries (scripts/licenses.mjs): Atlas's own list and the one of the program
// around it, both in the page the shipped build holds; and what makes the second one: a crate with no
// licence text stops the build and is named, and what only builds the program is not in the list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DESKTOP, OUT, TEMP, read } from '../lib.mjs';
import { removeFolder } from '../../service/test/lib/links.mjs';

const { chosenFiles, cratesOf, standardLibrary } = await import(pathToFileURL(join(DESKTOP, 'scripts', 'licenses.mjs')).href);

test('the shipped page carries both lists, and the second names what the program is made of', () => {
  const web = join(OUT, 'web-shipped');
  assert.match(read(join(web, 'licenses.txt')), /^ {2}leaflet /m);
  const text = read(join(web, 'licenses-desktop.txt'));
  const list = text.slice(0, text.indexOf('='.repeat(80)));
  for (const name of ['tauri', 'wry', 'tokio', 'webview2-com-sys', 'toml_edit', '@onlyworlds/sdk', 'Node.js', 'NSIS', 'nsis-tauri-utils', "Rust's standard library", 'Source Serif 4']) {
    assert.ok(list.split('\n').some((l) => l.startsWith(`  ${name} `)), `${name} is in the list`);
  }
  for (const words of ['Copyright Node.js contributors', 'Copyright (C) Microsoft Corporation', 'Mozilla Public License Version 2.0', 'The Source Serif 4 Project Authors']) assert.ok(text.includes(words), words);
  assert.ok(!text.includes('\r'), 'one kind of line ending');
});

test('a crate with no licence text is refused by name; a build dependency and a macro\'s own parser are left out', () => {
  const dir = join(TEMP, 'ow-bundle', `licenses-${process.pid}`);
  removeFolder(dir);
  try {
    const crate = (name, licence, kind = 'lib') => {
      mkdirSync(join(dir, name), { recursive: true });
      if (licence) writeFileSync(join(dir, name, 'LICENSE'), licence);
      return { id: name, name, version: '1.0.0', license: 'MIT', manifest_path: join(dir, name, 'Cargo.toml'), targets: [{ kind: [kind] }] };
    };
    const dep = (pkg, kind = null) => ({ pkg, dep_kinds: [{ kind }] });
    const meta = (bare) => ({
      packages: [crate('app'), crate('used', 'words of used'), crate('macro', 'words of macro', 'proc-macro'), crate('parser'), crate('builder'), crate('deep', bare ? null : 'words of deep')],
      resolve: { root: 'app', nodes: [
        { id: 'app', deps: [dep('used'), dep('macro'), dep('builder', 'build')] }, { id: 'used', deps: [dep('deep')] },
        { id: 'macro', deps: [dep('parser')] }, { id: 'parser', deps: [] }, { id: 'builder', deps: [] }, { id: 'deep', deps: [] },
      ] },
    });
    assert.throws(() => cratesOf(meta(true), {}), /deep 1\.0\.0 is in the build and has no licence text/);
    assert.deepEqual(cratesOf(meta(true), { deep: { as: 'used' } }).find((c) => c.name === 'deep').files[0].text, 'words of used');
    writeFileSync(join(dir, 'deep', 'LICENSE'), 'words of deep');
    assert.deepEqual(cratesOf(meta(false), {}).map((c) => c.name).sort(), ['deep', 'macro', 'used']);
  } finally { removeFolder(dir); }
});

test("Rust's standard library: the crates compiled into it are listed, the page's others are not, and one with no text is refused", () => {
  const part = (name, text) => `<h3>\u{1F4E6} ${name}</h3><p><b>License:</b> MIT</p>\n${text ? `<details><summary><code>LICENSE</code></summary>\n<pre>\n${text}\n</pre></details>` : ''}`;
  const page = `<h2 id="in-tree-files">In-tree files</h2><p>its own part</p><h2 id="out-of-tree-dependencies">Others</h2>${part('in-it-1.0.0', 'words &#60;of&#62; in-it')}${part('elsewhere-2.0.0+x', '')}`;
  const names = (...held) => standardLibrary(page, (n) => `words of ${n}`, '1.0.0', new Set(held));
  const got = names('std', 'core', 'in_it', 'addr2line');
  assert.deepEqual(got.map((p) => p.name), ["Rust's standard library", 'in-it', 'addr2line']);
  assert.equal(got[1].files[0].text, 'words <of> in-it');
  assert.throws(() => names('std', 'elsewhere'), /elsewhere 2\.0\.0\+x is in the build and has no licence text/);
  assert.throws(() => names('std', 'newcomer'), /newcomer is in the build and has no licence text/);
});

test('MIT is taken where a choice offers it, with the notices beside it, and never where the licences are joined', () => {
  const files = ['LICENSE-APACHE', 'LICENSE-MIT', 'LICENSE-THIRD-PARTY'].map((file) => ({ file, text: file }));
  assert.deepEqual(chosenFiles('MIT OR Apache-2.0', files).map((f) => f.file), ['LICENSE-MIT', 'LICENSE-THIRD-PARTY']);
  assert.equal(chosenFiles('Apache-2.0 AND MIT', files).length, 3);
  assert.equal(chosenFiles('CC0-1.0 OR MIT-0 OR Apache-2.0', files.slice(0, 1)).length, 1);
});
