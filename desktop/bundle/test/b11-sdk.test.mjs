// B11 (the bundle job, §3, §2c): the SDK moved, and the service sees it. `npm ls @onlyworlds/sdk`
// in desktop/service reads 4.237.0 (and the lock says so). A held world whose `elements/` is renamed
// `Elements/` turns unreadable, its problem line's `detail` holding `misnamed`; so does a held,
// ready world that gains an `Elements/` folder, or whose `world.json` becomes `World.json`, within
// the time a change takes (the service's S2: 300 ms to settle, a read). The window's own words for
// that line (window/src/lines.ts) give its sentence. S1 against the new key and the 4.227.1
// control runs in the service's cargo tests (tests_bundle.rs), which `npm run test:bundle` runs too.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DESKTOP, SERVICE, sandbox, installFrom, testBuild, startService, verb, cleanup, waitFor, json } from '../lib.mjs';

const WORLD_ID = 'a3eae04c-a454-45e0-8243-905466cde460';
const boxes = [];
after(async () => { for (const sb of boxes) await cleanup(sb); });

test('B11: npm ls reads 4.237.0, and the lock holds it', () => {
  const r = spawnSync('npm', ['ls', '@onlyworlds/sdk', '--json'], { cwd: SERVICE, encoding: 'utf8', shell: true });
  assert.equal(JSON.parse(r.stdout).dependencies['@onlyworlds/sdk'].version, '4.237.0', r.stdout);
  const lock = json(join(SERVICE, 'package-lock.json'));
  assert.equal(lock.packages['node_modules/@onlyworlds/sdk'].version, '4.237.0');
  assert.equal(json(join(SERVICE, 'package.json')).dependencies['@onlyworlds/sdk'], '4.237.0');
});

/** The window's sentence for a problem line, by the page's own code (bundled for Node by esbuild). */
async function windowSentence(line) {
  const out = join(process.env.TEMP, 'ow-bundle', `lines-${process.pid}.mjs`);
  const esbuild = join(SERVICE, 'node_modules', 'esbuild', 'bin', 'esbuild');
  const r = spawnSync(process.execPath, [esbuild, join(DESKTOP, 'window', 'src', 'lines.ts'), '--bundle', '--format=esm', '--platform=node', `--outfile=${out}`, '--log-level=error'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const m = await import(pathToFileURL(out).href);
  const parts = m.problemParts(line, 'Practice');
  return parts.map((p) => (typeof p === 'string' ? p : p.v ?? p.text ?? '')).join('');
}

async function heldReady(name) {
  const sb = sandbox(name);
  boxes.push(sb);
  installFrom(sb, testBuild());
  const world = join(sb.dir, 'worlds', 'practice');
  cpSync(join(SERVICE, 'test', 'fixtures', 'practice-world'), world, { recursive: true });
  await startService(sb);
  const h = verb(sb, ['hold', world]);
  assert.equal(h.json?.world?.state, 'ready', h.stdout);
  return { sb, world };
}

async function turnsMisnamed(sb, found, wanted) {
  await waitFor(() => verb(sb, ['worlds']).json?.worlds?.[0]?.state === 'unreadable', 5000, 'the world to turn unreadable');
  const probs = verb(sb, ['problems', WORLD_ID]).json.problems;
  const p = probs.find((x) => x.reason === 'world_unreadable');
  assert.ok(p, JSON.stringify(probs));
  assert.deepEqual(p.detail, { misnamed: { found, wanted } }, JSON.stringify(p));
  const said = await windowSentence(p);
  assert.ok(said.includes(found) && said.includes(wanted), said);
  assert.match(said, /^This world's folder holds /, said);
}

test('B11: a held world whose elements/ is renamed Elements/ turns unreadable, misnamed', async () => {
  const { sb, world } = await heldReady('b11-rename');
  renameSync(join(world, 'elements'), join(world, 'Elements'));
  await turnsMisnamed(sb, 'Elements/', 'elements/');
});

test('B11: a held, ready world that gains an Elements/ folder turns unreadable, misnamed', async () => {
  const sb = sandbox('b11-gain');
  boxes.push(sb);
  installFrom(sb, testBuild());
  // a world with no elements yet: world.json alone
  const world = join(sb.dir, 'worlds', 'bare');
  mkdirSync(world, { recursive: true });
  cpSync(join(SERVICE, 'test', 'fixtures', 'practice-world', 'world.json'), join(world, 'world.json'));
  await startService(sb);
  assert.equal(verb(sb, ['hold', world]).json?.world?.state, 'ready');
  const ability = join(SERVICE, 'test', 'fixtures', 'practice-world', 'elements', 'ability');
  mkdirSync(join(world, 'Elements'));
  cpSync(ability, join(world, 'Elements', 'ability'), { recursive: true });
  await turnsMisnamed(sb, 'Elements/', 'elements/');
});

test('B11: a held, ready world whose world.json becomes World.json turns unreadable, misnamed', async () => {
  const { sb, world } = await heldReady('b11-worldjson');
  renameSync(join(world, 'world.json'), join(world, 'World.json'));
  await turnsMisnamed(sb, 'World.json', 'world.json');
});
