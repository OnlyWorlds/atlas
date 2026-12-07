// links.mjs removes a link alone and never what it points at, even when the link will not go (the
// owner's rulings on code gate 3, M1). Every case here is built in a scratch folder of this check's
// own under TEMP\ow-bundle; every junction points at a scratch target of its own, never at a volume's
// root. Each target's files are counted before and after: a removal that reached through a link
// changes the count.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { TEMP } from '../lib.mjs';
import { linksUnder, removeFolder, removeLink } from '../../service/test/lib/links.mjs';

const ROOT = join(TEMP, 'ow-bundle', `links-${process.pid}`);
const WHO = process.env.USERNAME;
/** Every link a case made, and how to undo what was done to it, for the way out. */
const made = [];

function cmd(...args) {
  const r = spawnSync('cmd', ['/d', '/c', ...args], { encoding: 'utf8' });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}

function lstatOrNull(p) {
  try { return lstatSync(p); } catch { return null; }
}

/** A scratch target holding two files at its top and one beneath. */
function target(name) {
  const t = join(ROOT, name);
  mkdirSync(join(t, 'sub'), { recursive: true });
  writeFileSync(join(t, 'a.txt'), 'a');
  writeFileSync(join(t, 'b.txt'), 'b');
  writeFileSync(join(t, 'sub', 'deep.txt'), 'deep');
  return t;
}

/** The files under a scratch target (it holds no link), as paths below it. */
function files(t) {
  const out = [];
  const walk = (d, rel) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (lstatSync(p).isDirectory()) walk(p, `${rel}${n}/`);
      else out.push(`${rel}${n}`);
    }
  };
  walk(t, '');
  return out.sort();
}

function junction(link, to, undo = []) {
  const r = cmd('mklink', '/J', link, to);
  assert.ok(r.ok, `the junction made: ${r.out}`);
  made.push({ link, undo });
  return link;
}

/** A junction whose removal is refused: delete denied on the link itself and delete-child on its folder. */
function refused(link, to) {
  const parent = join(link, '..');
  junction(link, to, [['icacls', link, '/L', '/remove:d', WHO], ['icacls', parent, '/remove:d', WHO]]);
  for (const a of [['icacls', link, '/L', '/deny', `${WHO}:(DE)`], ['icacls', parent, '/deny', `${WHO}:(DC)`]]) {
    const r = cmd(...a);
    assert.ok(r.ok, `${a.join(' ')}: ${r.out}`);
  }
  const tried = spawnSync('cmd', ['/d', '/c', 'rmdir', link], { encoding: 'utf8' });
  assert.notEqual(tried.status, 0, 'the plant is made: rmdir is refused on the link');
  return link;
}

after(() => {
  // each link alone first, once what was done to it is undone: rmdir on a folder link, unlink on a file
  // link (not by the module under test, which a plant may have broken); then the folder, listed for
  // links without walking one (removeFolder)
  for (const { link, undo, file } of made.reverse()) {
    for (const u of undo) cmd(...u);
    if (!link || !lstatOrNull(link)) continue;
    try { if (file) unlinkSync(link); else rmdirSync(link); } catch (e) { console.error(`could not remove ${link}: ${e.code}`); }
  }
  if (existsSync(ROOT) && linksUnder(ROOT).length === 0) removeFolder(ROOT);
  else if (existsSync(ROOT)) console.error(`links left in ${ROOT}: ${linksUnder(ROOT).join(', ')}`);
});

test('M1: a read-only junction goes as the link alone, its target\'s files kept', () => {
  const t = target('m1-ro-target');
  const before = files(t);
  const box = join(ROOT, 'm1-ro-box');
  mkdirSync(box, { recursive: true });
  const link = junction(join(box, 'lnk'), t, [['attrib', '-R', '/L', join(box, 'lnk')]]);
  const r = cmd('attrib', '+R', '/L', link);
  assert.ok(r.ok, `attrib +R /L: ${r.out}`);
  let threw = null;
  try { removeFolder(box); } catch (e) { threw = e; }
  assert.deepEqual(files(t), before, 'the target\'s files, as before');
  if (threw) assert.ok(threw.message.includes(link), `the error names the link: ${threw.message}`);
  else assert.equal(lstatOrNull(box), null, 'the folder removed, the link in it alone');
});

test('M1: a junction that will not go stops the removal at once, naming it; nothing else removed', () => {
  const t = target('m1-refused-target');
  const before = files(t);
  const box = join(ROOT, 'm1-refused-box');
  mkdirSync(box, { recursive: true });
  writeFileSync(join(box, 'keep.txt'), 'kept');
  const link = refused(join(box, 'lnk'), t);
  assert.throws(() => removeLink(link), (e) => e.message.includes(link), 'removeLink throws, naming the link');
  assert.deepEqual(files(t), before, 'the target\'s files, as before, after removeLink');
  assert.throws(() => removeFolder(box), (e) => e.message.includes(link), 'removeFolder throws, naming the link');
  assert.deepEqual(files(t), before, 'the target\'s files, as before, after removeFolder');
  assert.ok(existsSync(join(box, 'keep.txt')), 'nothing else in the folder removed');
});

test('M1: a top folder that is a junction and will not go throws, its target\'s files kept', () => {
  const t = target('m1-top-target');
  const before = files(t);
  const box = join(ROOT, 'm1-top-box');
  mkdirSync(box, { recursive: true });
  const link = refused(join(box, 'lnk'), t);
  assert.throws(() => removeFolder(link), (e) => e.message.includes(link), 'removeFolder throws, naming the link');
  assert.deepEqual(files(t), before, 'the target\'s files, as before');
});

test('M1: a file symlink goes as the link alone, by unlink, the file it names kept', (t) => {
  const tg = target('m1-file-target');
  const before = files(tg);
  const box = join(ROOT, 'm1-file-box');
  mkdirSync(box, { recursive: true });
  const link = join(box, 'flink');
  const r = cmd('mklink', link, join(tg, 'a.txt'));
  if (!r.ok) { t.skip(`a file symlink cannot be made here (${r.out})`); return; }
  made.push({ link, undo: [], file: true });
  assert.deepEqual(removeFolder(box), [link], 'the file link found alone');
  assert.equal(lstatOrNull(box), null, 'the folder removed');
  assert.deepEqual(files(tg), before, 'the file it named, kept');
});

/** A plain folder holding a file at its top and one beneath. */
function plain(dir) {
  mkdirSync(join(dir, 'sub'), { recursive: true });
  writeFileSync(join(dir, 'top.txt'), 'top');
  writeFileSync(join(dir, 'sub', 'inner.txt'), 'inner');
  return dir;
}

/** The 8.3 short name `dir /x` gives for `name` in `parent`, or null when the volume makes none. */
function shortName(parent, name) {
  const r = cmd('dir', '/x', '/a', parent);
  // a line of `dir /x`: date, time, <DIR>, <JUNCTION> or size, the short name (when there is one), the
  // long name, and for a link its target in brackets
  const line = r.out.split(/\r?\n/).map((l) => l.replace(/ \[[^\]]*\]$/, '')).find((l) => l.endsWith(` ${name}`));
  const words = line ? line.slice(0, -name.length).trim().split(/\s+/) : [];
  const short = words[words.length - 1];
  return short && short.includes('~') ? short : null;
}

test('S1: a folder given with a trailing separator is removed whole, as a folder', () => {
  const box = plain(join(ROOT, 's1-trailing'));
  assert.deepEqual(removeFolder(`${box}${sep}`), [],'no link found: the folder itself is no link');
  assert.equal(lstatOrNull(box), null, 'the folder removed whole, its sub-folder too');
});

test('S1: a folder given by its 8.3 short name is removed whole, as a folder', (t) => {
  const parent = join(ROOT, 's1-short');
  const box = plain(join(parent, 'A-very-long-folder-name'));
  const short = shortName(parent, 'A-very-long-folder-name');
  if (!short) { t.skip('this volume makes no 8.3 short names'); return; }
  assert.deepEqual(removeFolder(join(parent, short)), [], 'no link found: the folder itself is no link');
  assert.equal(lstatOrNull(box), null, 'the folder removed whole, its sub-folder too');
});

test('S1: a junction given with a trailing separator or by its short name goes as the link alone', (t) => {
  const tg = target('s1-link-target');
  const before = files(tg);
  const parent = join(ROOT, 's1-links');
  mkdirSync(parent, { recursive: true });
  const one = junction(join(parent, 'trailing-link'), tg);
  assert.deepEqual(removeFolder(`${one}${sep}`), [one],'the link found alone, by its long name');
  assert.equal(lstatOrNull(one), null, 'the link removed');
  const two = junction(join(parent, 'A-very-long-link-name'), tg);
  const short = shortName(parent, 'A-very-long-link-name');
  if (!short) { t.skip('this volume makes no 8.3 short names'); return; }
  assert.deepEqual(removeFolder(join(parent, short)), [two], 'the link found alone, by its long name');
  assert.equal(lstatOrNull(two), null, 'the link removed');
  assert.deepEqual(files(tg), before, 'the target\'s files, as before');
});

test('gate 3, note 2: a plain file given is removed, not listed as a folder', () => {
  const f = join(ROOT, 'n2-file', '.claude.json');
  mkdirSync(join(ROOT, 'n2-file'), { recursive: true });
  writeFileSync(f, '{}');
  assert.deepEqual(removeFolder(f), [], 'no link in a file');
  assert.equal(lstatOrNull(f), null, 'the file removed');
});

for (const [what, deny] of [['resolved', 'RX'], ['listed', 'RD']]) test(`gate 3, note 2: a folder that cannot be ${what} stops the listing, named; nothing removed`, () => {
  const box = plain(join(ROOT, `n2-box-${deny}`));
  const shut = join(box, 'sub');
  made.push({ link: null, undo: [['icacls', shut, '/remove:d', WHO]] });
  const r = cmd('icacls', shut, '/deny', `${WHO}:(${deny})`);
  assert.ok(r.ok, `icacls /deny: ${r.out}`);
  assert.throws(() => readdirSync(shut), 'the plant is made: the folder cannot be listed');
  assert.throws(() => linksUnder(box), (e) => e.message.includes(shut), 'linksUnder throws, naming the folder');
  assert.throws(() => removeFolder(box), (e) => e.message.includes(shut), 'removeFolder throws, naming the folder');
  assert.ok(existsSync(join(box, 'top.txt')), 'nothing in the folder removed');
});

test('gate 4, S3: a path that is not absolute is refused, named, before anything is listed or removed', () => {
  // the current folder is a scratch box of this check's own, holding a file, a sub-folder and a junction
  // to a scratch target: a path resolved against the current folder would reach each of them
  const tg = target('s3-target');
  const before = files(tg);
  const box = plain(join(ROOT, 's3-box'));
  const link = junction(join(box, 'lnk'), tg);
  const drive = box.slice(0, 2);
  assert.match(drive, /^[A-Za-z]:$/, 'the scratch box is on a drive');
  const given = ['', '.', '..', drive, drive.toLowerCase(), 'sub', `.${sep}sub`, `sub${sep}`, 'lnk', `${sep}ow-bundle-s3-${process.pid}-absent`, `${drive}ow-bundle-s3-absent`];
  const was = process.cwd();
  process.chdir(box);
  try {
    for (const g of given) {
      for (const [name, fn] of [['linksUnder', linksUnder], ['removeFolder', removeFolder]]) {
        assert.throws(() => fn(g), (e) => e.message.includes(`"${g}" is not an absolute path`), `${name}("${g}") refused, naming it`);
        assert.ok(lstatOrNull(link), `the junction in the current folder kept, after ${name}("${g}")`);
        assert.ok(existsSync(join(box, 'top.txt')) && existsSync(join(box, 'sub', 'inner.txt')), `the current folder's files kept, after ${name}("${g}")`);
        assert.deepEqual(files(tg), before, `the target's files, as before, after ${name}("${g}")`);
      }
    }
  } finally {
    process.chdir(was);
  }
});

// Gate 5, S2: spellings with no drive that Node resolves against the current drive. Each is aimed at a
// scratch folder of this check's own (its path with the drive taken off) or at a name that is not
// there, so a red run removes nothing but scratch. The current folder is a scratch box on that drive.
// one backslash by its code, so no spelling below depends on how many a shell or an editor kept
const BS = String.fromCharCode(92);
const S2 = [
  ['two backslashes and a name (a server, no share)', () => `${BS}${BS}ow-bundle-s2-${process.pid}-absent`],
  ['two backslashes, a name and a backslash (a server, no share)', () => `${BS}${BS}ow-bundle-s2-${process.pid}-absent${BS}`],
  ['three backslashes and a path', (victim) => `${BS}${BS}${victim.slice(2)}`],
  ['four forward slashes and a path', (victim) => `///${victim.slice(2).split(BS).join('/')}`],
  ['two backslashes, ? and a backslash alone', () => `${BS}${BS}?${BS}`],
];
for (const [what, spell] of S2) test(`gate 5, S2: a path with no drive, ${what}, is refused, named; nothing removed`, () => {
  const box = plain(join(ROOT, `s2-box-${S2.findIndex((s) => s[0] === what)}`));
  const victim = plain(join(ROOT, `s2-victim-${S2.findIndex((s) => s[0] === what)}`));
  const g = spell(victim);
  const was = process.cwd();
  process.chdir(box);
  try {
    for (const [name, fn] of [['linksUnder', linksUnder], ['removeFolder', removeFolder]]) {
      assert.throws(() => fn(g), (e) => e.message.includes(`"${g}" is not an absolute path`), `${name}("${g}") refused, naming it`);
      assert.ok(existsSync(join(victim, 'top.txt')) && existsSync(join(victim, 'sub', 'inner.txt')), `the folder it names kept, after ${name}("${g}")`);
    }
  } finally {
    process.chdir(was);
  }
});

test('gate 5, S2: a full path is still taken: by a drive, by the long prefix, by a server and share', () => {
  const box = plain(join(ROOT, 's2-taken'));
  for (const g of [box, `${BS}${BS}?${BS}${box}`, `${BS}${BS}localhost${BS}${box[0]}$${box.slice(2)}`]) assert.deepEqual(linksUnder(g), [], `${g} listed`);
});

test('gate 5, note 6: removeLink refuses a path that is not absolute, naming it; nothing removed', () => {
  const box = plain(join(ROOT, 'n6-box'));
  writeFileSync(join(box, 'plain.txt'), 'plain');
  mkdirSync(join(box, 'emptydir'));
  const was = process.cwd();
  process.chdir(box);
  try {
    for (const g of ['plain.txt', 'emptydir', `.${sep}emptydir`, `${BS}${BS}${join(box, 'emptydir').slice(2)}`]) {
      assert.throws(() => removeLink(g), (e) => e.message.includes(`"${g}" is not an absolute path`), `removeLink("${g}") refused, naming it`);
    }
  } finally {
    process.chdir(was);
  }
  assert.ok(existsSync(join(box, 'plain.txt')) && existsSync(join(box, 'emptydir')), 'the file and the empty folder kept');
});
