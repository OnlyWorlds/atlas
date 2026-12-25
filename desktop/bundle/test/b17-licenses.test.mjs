// The licences the app carries (scripts/licenses.mjs): Atlas's own list and the one of the program
// around it, both in the page the shipped build holds; and what makes the second one: a crate with no
// licence text stops the build and is named, and what only builds the program is not in the list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { DESKTOP, OUT, TEMP, read } from '../lib.mjs';
import { removeFolder } from '../../service/test/lib/links.mjs';

const { CRATE_TEXTS, aroundIt, chosenFiles, cratesOf, headOf, nodeLicence, standardLibrary, toolLicences } = await import(pathToFileURL(join(DESKTOP, 'scripts', 'licenses.mjs')).href);
const { TOOLS, variableOf } = await import(pathToFileURL(join(DESKTOP, 'scripts', 'tools.mjs')).href);

test('the shipped page carries both lists, and the second names what the program is made of', () => {
  const web = join(OUT, 'web-shipped');
  assert.match(read(join(web, 'licenses.txt')), /^ {2}leaflet /m);
  const text = read(join(web, 'licenses-desktop.txt'));
  const list = text.slice(0, text.indexOf('='.repeat(80)));
  for (const name of ['tauri', 'wry', 'tokio', 'webview2-com-sys', 'toml_edit', '@onlyworlds/sdk', 'Node.js', 'NSIS', 'nsis-tauri-utils', "Rust's standard library", 'Source Serif 4']) {
    assert.ok(list.split('\n').some((l) => l.startsWith(`  ${name} `)), `${name} is in the list`);
  }
  for (const words of ['Copyright Node.js contributors', 'Copyright (C) Microsoft Corporation', 'Mozilla Public License Version 2.0', 'the fiat-crypto authors', 'UNICODE, INC. LICENSE AGREEMENT', 'The Source Serif 4 Project Authors', 'Adobe Systems Incorporated (http://www.adobe.com/), with Reserved Font Name']) assert.ok(text.includes(words), words);
  assert.ok(!text.includes('\r'), 'one kind of line ending');
  // each tool in a tab, with the texts the build unpacked for it
  for (const t of TOOLS) {
    assert.ok(list.includes(`\n  ${t.title} (`), `${t.title} is in the list`);
    const own = read(join(OUT, 'tools', t.id, 'licenses.txt')).replace(/\r\n/g, '\n').trim();
    assert.ok(own.length > 200 && text.includes(own), `${t.title}'s own texts`);
  }
});

test("a tool in a tab brings its own licence texts, read from its archive; one that has none is refused by name", async () => {
  const dir = join(TEMP, 'ow-bundle', `licenses-tools-${process.pid}`);
  removeFolder(dir);
  mkdirSync(dir, { recursive: true });
  try {
    const from = { env: {}, cache: join(dir, 'cache') };
    const tool = (id, title, files) => {
      const blocks = Object.entries(files).flatMap(([name, text]) => {
        const head = Buffer.alloc(512), body = Buffer.from(text);
        head.write(name, 0);
        head.write(body.length.toString(8).padStart(11, '0') + '\0', 124);
        head.write('0', 156);
        return [head, body, Buffer.alloc((512 - (body.length % 512)) % 512)];
      });
      const bytes = gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
      from.env[variableOf(id)] = join(dir, `${id}.tar.gz`);
      writeFileSync(from.env[variableOf(id)], bytes);
      return { id, title, archive: `https://example.com/${id}.tar.gz`, sha256: createHash('sha256').update(bytes).digest('hex') };
    };
    const page = { 'index.html': '<!doctype html>', 'assets/a.js': '1;' };
    const lens = tool('a-lens', 'A Lens', { ...page, 'licenses.txt': 'words of its packages\r\n', 'licenses-icons.txt': 'words of its icons' });
    const map = tool('a-map', 'A Map', { ...page, 'licenses.txt': 'words of the map' });
    const got = await toolLicences([lens, map], from);
    assert.deepEqual(got.map((p) => [p.name, p.files]), [
      ['A Lens', [{ file: 'licenses.txt', text: 'words of its packages' }, { file: 'licenses-icons.txt', text: 'words of its icons' }]],
      ['A Map', [{ file: 'licenses.txt', text: 'words of the map' }]],
    ]);
    const bare = tool('bare', 'Bare Tool', { ...page, 'licenses-icons.txt': 'words of its icons' });
    await assert.rejects(toolLicences([lens, bare], from), /Bare Tool is carried in a tab of the app, and its archive \(https:\/\/example\.com\/bare\.tar\.gz\) holds no licenses\.txt/);
    await assert.rejects(toolLicences([{ ...lens, sha256: 'another' }], from), /is not the one desktop\/tools\.json names/);
  } finally { removeFolder(dir); }
});

test("Node's licence is asked for again when a server fails once, and is taken only as the one kept by its hash", async () => {
  const cache = join(TEMP, 'ow-bundle', `licenses-node-${process.pid}`);
  removeFolder(cache);
  const words = 'words of Node', sha256 = createHash('sha256').update(words).digest('hex');
  let asked = 0;
  const s = createServer((_, res) => { asked += 1; if (asked === 1) res.writeHead(503).end(); else res.end(words); });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const from = { cache, url: `http://127.0.0.1:${s.address().port}/LICENSE`, waits: [1, 1] };
  try {
    await assert.rejects(nodeLicence({ ...from, sha256: 'another' }), /not the kept NODE_LICENSE_SHA256 another/);
    asked = 0;
    assert.equal((await nodeLicence({ ...from, sha256 })).files[0].text, words);
    assert.equal(asked, 2);
    await nodeLicence({ ...from, sha256 });
    assert.equal(asked, 2, 'then it is kept');
  } finally { s.close(); removeFolder(cache); }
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

test('a licence file deeper inside a crate goes along with it when it is named, and stops the build when it is not', () => {
  const dir = join(TEMP, 'ow-bundle', `licenses-deeper-${process.pid}`);
  removeFolder(dir);
  try {
    const put = (path) => { mkdirSync(join(dir, 'ring', path, '..'), { recursive: true }); writeFileSync(join(dir, 'ring', path), `words of ${path}`); };
    const meta = {
      packages: [{ id: 'app', name: 'app', targets: [] }, { id: 'ring', name: 'ring', version: '1.0.0', license: 'MIT OR Apache-2.0', manifest_path: join(dir, 'ring', 'Cargo.toml'), targets: [{ kind: ['lib'] }] }],
      resolve: { root: 'app', nodes: [{ id: 'app', deps: [{ pkg: 'ring', dep_kinds: [{ kind: null }] }] }, { id: 'ring', deps: [] }] },
    };
    const files = (more, notInIt) => cratesOf(meta, {}, more, notInIt)[0].files.map((f) => f.file);
    for (const f of ['LICENSE-MIT', 'LICENSE-APACHE', 'src/lib.rs', 'src/license.rs', 'tests/data/LICENSE', 'benches/COPYING', 'examples/a/LICENSE', 'fuzz/LICENSE']) put(f);
    assert.deepEqual(files({}, {}), ['LICENSE-MIT'], 'what is plainly not compiled in is passed over');
    put('third_party/fiat/LICENSE');
    assert.throws(() => files({}, {}), /ring 1\.0\.0 has a licence of its own for a part of it, third_party\/fiat\/LICENSE\./);
    assert.deepEqual(files({ ring: ['third_party/fiat/LICENSE'] }, {}), ['LICENSE-MIT', 'third_party/fiat/LICENSE']);
    assert.deepEqual(files({}, { ring: ['third_party/'] }), ['LICENSE-MIT']);
    assert.throws(() => files({}, { ring: ['third_party'] }), /third_party\/fiat/, 'a folder is named with its slash');
    assert.throws(() => files({ ring: ['third_party/fiat/LICENSE', 'src/LICENSE'] }, {}), /ring 1\.0\.0 no longer has src\/LICENSE/);
    put('src/tables/licenses/words.txt');
    assert.throws(() => files({}, { ring: ['third_party/'] }), /src\/tables\/licenses\/words\.txt/);
  } finally { removeFolder(dir); }
});

test('the text kept for dlopen2 has every copyright line of its own file', () => {
  for (const name of ['dlopen2', 'dlopen2_derive']) for (const who of ['2017 Szymon Wieloch', '2019 Ahmed Masud <ahmed.masud@saf.ai>', '2022 OpenByte <development.openbyte@gmail.com>']) assert.ok(CRATE_TEXTS[name].text.includes(who), `${name}: ${who}`);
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

test("what comes around the program is named by system, and the list's head says what it leaves out", () => {
  const words = (platform) => aroundIt(platform).map((p) => [p.name, p.files.map((f) => f.text).join('\n')]);
  const linux = new Map(words('linux'));
  assert.deepEqual([...linux.keys()], ["The AppImage's runtime", 'AppRun', 'linuxdeploy']);
  // the runtime is one static program: its own notice, and one of each library in it
  for (const who of ['2004-23 probonopd', 'Rich Felker', 'Dave Vasilevsky', 'Meta Platforms', 'Jean-loup Gailly and Mark Adler', 'Daan Leijen', 'GNU LESSER GENERAL PUBLIC LICENSE']) assert.ok(linux.get("The AppImage's runtime").includes(who), who);
  assert.ok(linux.get('AppRun').includes('2004-18 Simon Peter'));
  assert.ok(linux.get('linuxdeploy').includes('2018 TheAssassin'));
  assert.ok(words('win32').some(([name]) => name === 'NSIS'));
  assert.deepEqual(words('darwin'), []);
  const about = /The AppImage also carries libraries of the Linux system/;
  assert.match(headOf('linux'), about);
  for (const platform of ['win32', 'darwin']) assert.doesNotMatch(headOf(platform), about);
  for (const platform of ['linux', 'win32', 'darwin']) assert.match(headOf(platform), /MIT is the one taken if the part ships its text/);
});

test('MIT is taken where a choice offers it, with the notices beside it, and never where the licences are joined', () => {
  const files = ['LICENSE-APACHE', 'LICENSE-MIT', 'LICENSE-THIRD-PARTY'].map((file) => ({ file, text: file }));
  assert.deepEqual(chosenFiles('MIT OR Apache-2.0', files).map((f) => f.file), ['LICENSE-MIT', 'LICENSE-THIRD-PARTY']);
  assert.equal(chosenFiles('Apache-2.0 AND MIT', files).length, 3);
  assert.equal(chosenFiles('CC0-1.0 OR MIT-0 OR Apache-2.0', files.slice(0, 1)).length, 1);
});
