// The tools carried in tabs (tools.json, scripts/tools.mjs): an archive is unpacked only when it is the
// one tools.json names, whichever road it came by. One altered byte stops the build, both hashes named,
// and what an earlier build unpacked stays as it was. The archive here is the test's own, made whole,
// so these checks need no release and reach no web address.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { DESKTOP, TEMP } from '../lib.mjs';
import { removeFolder } from '../../service/test/lib/links.mjs';

const { TOOLS, archiveOf, filesOf, placeTools, variableOf } = await import(pathToFileURL(join(DESKTOP, 'scripts', 'tools.mjs')).href);
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const dir = join(TEMP, 'ow-bundle', `tools-${process.pid}`);
removeFolder(dir);
mkdirSync(dir, { recursive: true });
after(() => removeFolder(dir));

/** A .tar.gz of these entries: [path, text, kind, size], kind '0' a file, '5' a folder, '2' a link; the size as its header says it. */
function archive(entries) {
  const blocks = [];
  for (const [name, text = '', kind = '0', size] of entries) {
    const body = Buffer.from(text);
    const head = Buffer.alloc(512);
    head.write(name, 0);
    head.write('0000644\0', 100);
    head.write(size ?? body.length.toString(8).padStart(11, '0') + '\0', 124);
    head.write(kind, 156);
    head.write('ustar\0', 257);
    blocks.push(head, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}
const WHOLE = archive([['./', '', '5'], ['./index.html', '<!doctype html>a tool'], ['./assets/', '', '5'], ['./assets/a.js', 'let a = 1;'], ['./_headers', 'x'], ['./_redirects', 'x']]);
const ALTERED = Buffer.from(WHOLE);
ALTERED[ALTERED.length >> 1] ^= 0x01;

/** The archive answered from this computer, and how often it was asked for; `first`: what the first askings get in its place. */
async function served(bytes, f, first = []) {
  let asked = 0;
  const s = createServer((_, res) => {
    const instead = first[asked++];
    if (instead === 'dropped') res.destroy();
    else if (instead === 'cut') { res.writeHead(200, { 'Content-Length': WHOLE.length }); res.write(WHOLE.subarray(0, 20), () => res.destroy()); }
    else if (instead) res.writeHead(instead).end();
    else if (bytes) res.end(bytes); else res.writeHead(404).end();
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  try { return await f(`http://127.0.0.1:${s.address().port}/lens.tar.gz`, () => asked); } finally { s.close(); }
}
const tool = (address = 'http://127.0.0.1:9/never') => ({ id: 'a-lens', title: 'A Lens', line: 'x', archive: address, sha256: sha256(WHOLE) });
const VARIABLE = variableOf('a-lens');
let n = 0;
const fresh = () => { const d = join(dir, `run-${++n}`); return { cache: join(d, 'cache'), out: join(d, 'out') }; };
const bothNamed = (e) => {
  for (const part of ['A Lens is carried in a tab of the app', sha256(ALTERED), sha256(WHOLE), 'The build stops here']) assert.ok(e.message.includes(part), `${part}: ${e.message}`);
  return true;
};

test('B14: every tool of tools.json has its id, words, address and a lower-case SHA-256', () => {
  assert.ok(TOOLS.length > 0);
  for (const t of TOOLS) {
    assert.match(t.id, /^[a-z][a-z-]*$/);
    assert.ok(t.title && t.line);
    assert.match(t.archive, /^https:\/\/github\.com\/OnlyWorlds\/[\w-]+\/releases\/download\/[\w.-]+\/[\w-]+\.tar\.gz$/);
    assert.match(t.sha256, /^[0-9a-f]{64}$/);
  }
});

test('B14: the archive as it was named is unpacked, the web host\'s own rules left out', async () => {
  const at = fresh();
  const local = join(dir, 'whole.tar.gz');
  writeFileSync(local, WHOLE);
  await placeTools({ tools: [tool()], ...at, env: { [VARIABLE]: local } });
  assert.deepEqual(readdirSync(join(at.out, 'a-lens'), { recursive: true }).map((p) => p.replace(/\\/g, '/')).sort(), ['assets', 'assets/a.js', 'index.html']);
  assert.equal(readFileSync(join(at.out, 'a-lens', 'assets', 'a.js'), 'utf8'), 'let a = 1;');
});

test('B14: one altered byte in a local copy stops it, and what was unpacked before stays', async () => {
  const at = fresh();
  const local = join(dir, 'altered.tar.gz');
  writeFileSync(local, ALTERED);
  mkdirSync(join(at.out, 'a-lens'), { recursive: true });
  writeFileSync(join(at.out, 'a-lens', 'index.html'), 'the last build\'s');
  await assert.rejects(placeTools({ tools: [tool()], ...at, env: { [VARIABLE]: local } }), bothNamed);
  assert.equal(readFileSync(join(at.out, 'a-lens', 'index.html'), 'utf8'), 'the last build\'s');
});

test('B14: one altered byte in what the address answers stops it, and nothing is kept', async () => {
  const at = fresh();
  await served(ALTERED, (address) => assert.rejects(placeTools({ tools: [tool(address)], ...at, env: {} }), bothNamed));
  assert.ok(!existsSync(at.cache) && !existsSync(at.out));
});

test('B14: a fetched archive is kept and not fetched twice; one altered byte in the kept copy stops it', async () => {
  const at = fresh();
  await served(WHOLE, async (address, asked) => {
    const t = tool(address);
    assert.deepEqual(await archiveOf(t, { ...at, env: {} }), WHOLE);
    assert.deepEqual(await archiveOf(t, { ...at, env: {} }), WHOLE);
    assert.equal(asked(), 1);
    const kept = readdirSync(at.cache);
    assert.equal(kept.length, 1);
    writeFileSync(join(at.cache, kept[0]), ALTERED);
    await assert.rejects(archiveOf(t, { ...at, env: {} }), bothNamed);
    assert.equal(asked(), 1, 'not fetched over');
  });
});

test('B14: an archive that is not there stops it, and says how to build without it', async () => {
  const at = fresh();
  await served(null, (address) => assert.rejects(archiveOf(tool(address), { ...at, env: {} }), (e) => {
    for (const part of [address, 'HTTP 404', `${VARIABLE}=<path>`]) assert.ok(e.message.includes(part), e.message);
    return true;
  }));
  const gone = join(dir, 'not-there.tar.gz');
  await assert.rejects(archiveOf(tool(), { ...at, env: { [VARIABLE]: gone } }), (e) => e.message.includes(VARIABLE) && e.message.includes(gone));
});

test('B14: a connection that fails and a server\'s own fault are tried again, three times in all; a no and another archive are not', async () => {
  const waits = [1, 1];
  const once = { ...fresh(), env: {}, waits };
  for (const first of [[503, 502], ['dropped', 'dropped'], ['cut', 500]]) {
    await served(WHOLE, async (address, asked) => {
      assert.deepEqual(await archiveOf(tool(address), { ...fresh(), env: {}, waits }), WHOLE);
      assert.equal(asked(), 3, String(first));
    }, first);
  }
  for (const [first, why] of [[[503, 503, 503], /HTTP 503/], [['dropped', 'dropped', 'dropped'], /could not be fetched/]]) {
    await served(WHOLE, async (address, asked) => {
      await assert.rejects(archiveOf(tool(address), once), why);
      assert.equal(asked(), 3, 'never a fourth');
    }, first);
  }
  await served(null, async (address, asked) => { await assert.rejects(archiveOf(tool(address), once), /HTTP 404/); assert.equal(asked(), 1); });
  await served(ALTERED, async (address, asked) => { await assert.rejects(archiveOf(tool(address), once), bothNamed); assert.equal(asked(), 1); });
});

test('B14: an entry that is a link, or whose path leaves the folder, is refused', () => {
  const page = ['index.html', 'x'];
  assert.equal(filesOf(archive([page])).size, 1);
  for (const [entries, why] of [[[page, ['a', '', '2']], /neither a file nor a folder/], [[page, ['../a', 'x']], /name the app does not carry/], [[page, ['/a', 'x']], /name the app does not carry/], [[['a.js', 'x']], /no index\.html/]]) {
    assert.throws(() => filesOf(archive(entries)), why);
  }
});

test('B14: an archive that is not whole, or holds two files Windows takes for one, is refused', () => {
  const page = ['index.html', 'x'];
  for (const [entries, why] of [
    [[['a.js', 'let a = 1;', '0', 'none\0'], page], /size of its entry "a\.js" is no number/],
    [[['a.js', 'let a = 1;', '0', '\0'], page], /size of its entry "a\.js" is no number/],
    [[page, ['a.js', 'let a = 1;', '0', '00000077777\0']], /"a\.js" runs past the archive's end/],
    [[page, ['A.js', 'x'], ['a.js', 'y']], /two of its files are named "a\.js" on Windows/],
    [[page, page], /two of its files are named "index\.html"/],
  ]) assert.throws(() => filesOf(archive(entries)), why);
  // the control: the same entries, whole
  assert.equal(filesOf(archive([page, ['a.js', 'let a = 1;'], ['b.js', 'y']])).size, 3);
});

test('B14: no variable names another folder for the build to carry tools from', () => {
  const rs = readFileSync(join(DESKTOP, 'src-tauri', 'build.rs'), 'utf8');
  assert.ok(rs.includes('carried(None, "../out/tools",'));
  assert.deepEqual([...rs.matchAll(/env::var\("(\w+)"\)|"(OW_\w+)"/g)].map((m) => m[1] ?? m[2]).filter((v) => /TOOL/.test(v)), []);
});

test('B14: the suite\'s own tools are in the test build, and nothing of them in the shipped one: their pages, their switches, the capability', () => {
  const pages = [['tool', 'The suite\'s own page, in a tab of its own'], ['game', 'The suite\'s own game, in a tab of its own']];
  for (const [of, page] of pages) assert.ok(readFileSync(join(DESKTOP, 'suite', 'planted', of, 'index.html'), 'utf8').includes(page));
  const exe = (...of) => {
    const at = join(DESKTOP, 'out', ...of);
    assert.ok(existsSync(at), `${at} is not built: run \`npm run build:shipped\` and \`npm run build:test\` first`);
    return readFileSync(at);
  };
  const [test, shipped] = [exe('test', 'OnlyWorlds-test.exe'), exe('shipped', 'OnlyWorlds.exe')];
  for (const words of [...pages.map((p) => p[1]), 'OW_DESKTOP_TEST_PLANTED', 'OW_DESKTOP_TEST_PRESS', 'OW_DESKTOP_TEST_HOLD_MAKE', 'said.log', 'heard.log']) {
    assert.equal(test.includes(words), true, `the control: the test build holds "${words}"`);
    assert.equal(shipped.includes(words), false, words);
  }
  // what each build was told of its views' rights, on top of the shell's own files
  const told = (kind) => readFileSync(join(DESKTOP, 'out', `tauri.${kind}.conf.json`), 'utf8').includes('tool-planted');
  assert.deepEqual([told('test'), told('shipped')], [true, false]);
  assert.ok(!readdirSync(join(DESKTOP, 'src-tauri', 'capabilities')).some((f) => readFileSync(join(DESKTOP, 'src-tauri', 'capabilities', f), 'utf8').includes('planted')));
});

test('B14: every file of each tool is in the shipped program as its archive holds it, its licence texts with it', () => {
  const shipped = readFileSync(join(DESKTOP, 'out', 'shipped', 'OnlyWorlds.exe'));
  for (const t of TOOLS) {
    const at = join(DESKTOP, 'out', 'tools', t.id);
    const files = readdirSync(at, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name));
    assert.ok(files.length > 3, `${t.id}: ${files.length} files`);
    for (const f of files) {
      const bytes = readFileSync(f);
      assert.ok(shipped.includes(bytes), f);
      // the control: the same with its last byte another
      bytes[bytes.length - 1] ^= 0xff;
      assert.ok(!shipped.includes(bytes), `${f}, altered`);
    }
  }
  // what a tool's page is made of asks for its words to go along; Tangle's icons are a font of a package's, in its one list
  for (const t of TOOLS) for (const text of ['licenses.txt', ...(t.id === 'tangle' ? [] : ['licenses-icons.txt'])]) assert.ok(existsSync(join(DESKTOP, 'out', 'tools', t.id, text)), `${t.id}: ${text}`);
  assert.match(readFileSync(join(DESKTOP, 'out', 'tools', 'tangle', 'licenses.txt'), 'utf8'), /^ {2}material-icons .*\(Apache-2\.0\)/m);
});

test('B14: the step the build runs exits 1 on an archive that is another one', () => {
  const env = { ...process.env };
  for (const t of TOOLS) env[variableOf(t.id)] = join(dir, 'step.tar.gz');
  // it holds no page, so even with the check taken out it never takes the place of what out/tools holds
  const other = archive([['a.js', 'x']]);
  writeFileSync(join(dir, 'step.tar.gz'), other);
  const r = spawnSync(process.execPath, [join(DESKTOP, 'scripts', 'tools.mjs')], { env, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 1);
  assert.ok(r.stderr.includes(TOOLS[0].sha256) && r.stderr.includes(sha256(other)), r.stderr);
});
