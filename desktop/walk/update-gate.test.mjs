/**
 * The update's Restart pressed while a close is under way (the deb job, on the installed .deb's
 * program, OW_WALK_BIN): the person closes the window while the page is still busy, so the close
 * gate runs and waits for the page; the update's offer shows in those seconds and the person presses
 * Restart to update. That press meets a gate already running. Read: the update log's lines, and
 * whether the close that follows installs the update (dpkg's version, the app's own log).
 *
 * How the gate is held running, honestly: the page is made busy for 9 s (a script that runs that
 * long in Atlas's view, as a heavy page would), so the gate's question to the page waits behind it,
 * well inside the gate's own 11.5 s ceiling; the feed holds its answer until the close is sent, so
 * the offer comes after the close, as it would for a person whose close came first. The offer is a
 * modal dialog of the app's: GTK lets no close reach the window under it, so the close comes first.
 *
 *   node --test walk/update-gate.test.mjs   (walk.sh walk update-gate runs it, under xvfb-run)
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { freshDir, geometry, launchApp, picture, say, sleep, windowsOf } from './lib/app.mjs';
import { serveFeed } from '../scripts/port-update/feed.mjs';

const DESKTOP = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const N = process.env.OW_PAIR_N || '1.125.51';
const N1 = process.env.OW_PAIR_N1 || '1.125.52';
const debOf = (v) => join(DESKTOP, 'out', 'port-update', v, `OnlyWorlds_${v}_amd64.deb`);
const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', ...opts });
const dpkgVersion = (pkg) => sh('dpkg-query', ['-W', '-f=${Status}|${Version}', pkg]).stdout.trim();
let app = null;
let served = null;

after(async () => {
  if (app && app.alive()) await app.kill();
  served?.close();
});

test('9. a Restart pressed while a close is under way: the close that follows installs the update', async () => {
  // N installed (as root, from the pair the job built): the road starts from N
  const copy = join(tmpdir(), `OnlyWorlds_${N}_amd64.deb`);
  writeFileSync(copy, readFileSync(debOf(N)));
  chmodSync(copy, 0o644);
  const back = sh('sudo', ['dpkg', '-i', copy]);
  const pkg = sh('dpkg-deb', ['-f', debOf(N), 'Package']).stdout.trim();
  say(`N installed for this case: dpkg -i exit ${back.status}; ${pkg} ${dpkgVersion(pkg)}`);
  assert.equal(dpkgVersion(pkg), `install ok installed|${N}`);
  // the feed offers N+1's .deb (and its AppImage), its answer held until the close is sent
  let release;
  const hold = new Promise(r => { release = r; });
  served = await serveFeed(N1, { 'linux-x86_64-appimage': join(DESKTOP, 'out', 'port-update', N1, `OnlyWorlds_${N1}_amd64.AppImage`), 'linux-x86_64-deb': debOf(N1) }, { hold });
  const data = freshDir('update-gate-data');
  const versionFile = join(data, 'version.txt');
  const updateLog = () => (existsSync(join(data, 'update.log')) ? readFileSync(join(data, 'update.log'), 'utf8') : '');
  app = await launchApp({ dataDir: data, grant: null, env: { OW_DESKTOP_UPDATE_FEED: served.url, OW_DESKTOP_VERSION_FILE: versionFile } });
  await app.waitFor(() => Boolean(document.querySelector('.atlas-landing [data-action="start-world"]')), null, 30000, 'the first screen');
  assert.equal(readFileSync(versionFile, 'utf8').trim(), `version ${N}`, 'N runs');
  for (const until = Date.now() + 15000; Date.now() < until && !served.seen.some(r => r.url.startsWith('/latest.json'));) await sleep(200);
  assert.ok(served.seen.some(r => r.url.startsWith('/latest.json')), 'the app asked the feed (its answer held)');
  // the page busy for 9 s, from 50 ms from now: the gate's question to it waits behind that
  await app.eval(() => { setTimeout(() => { const t = Date.now(); while (Date.now() - t < 9000) { /* a page at work */ } }, 50); });
  await sleep(300);
  // the person's close: the gate starts and waits for the busy page
  const t0 = Date.now();
  await app.sendClose();
  say('the close sent (WM_DELETE_WINDOW): the gate waits for the page, busy for 9 s');
  await sleep(500);
  release();
  // the offer: a dialog of the app's titled OnlyWorlds beside its main window
  let offer = null;
  for (const until = Date.now() + 8000; Date.now() < until && !offer;) {
    if (/offer shown: /.test(updateLog())) {
      offer = windowsOf(app.pid).filter(w => w !== app.win).map(w => ({ w, name: sh('xdotool', ['getwindowname', String(w)]).stdout.trim(), g: geometry(w) })).find(x => x.name === 'OnlyWorlds') ?? null;
    }
    if (!offer) await sleep(200);
  }
  say(`the offer ${offer ? `shows ${Date.now() - t0} ms after the close: window ${offer.w}, ${offer.g.width}x${offer.g.height}` : 'did not show'}; update.log:\n${updateLog().trim()}`);
  assert.ok(offer, 'the offer shows while the gate waits');
  picture('update-gate-1-the-offer.png');
  // Restart to update, by a person's keys: the pointer in it, its focus, Tab to Restart, space
  sh('xdotool', ['mousemove', '--window', String(offer.w), '20', '20']);
  sh('xdotool', ['windowfocus', String(offer.w)]);
  await sleep(300);
  for (const k of ['Tab', 'space']) { sh('xdotool', ['key', k]); await sleep(300); }
  for (const until = Date.now() + 5000; Date.now() < until && !/pressed: restart/.test(updateLog());) await sleep(200);
  const pressedAt = Date.now() - t0;
  say(`Restart to update pressed ${pressedAt} ms after the close (inside the page's 9 s)`);
  assert.ok(/pressed: restart/.test(updateLog()), 'Restart to update pressed');
  // the press met the close's gate still running: the shell says so in its own line
  for (const until = Date.now() + 5000; Date.now() < until && !/^a close is under way: the restart counts as later$/m.test(updateLog());) await sleep(200);
  assert.ok(/^a close is under way: the restart counts as later$/m.test(updateLog()), `the Restart met the close under way (pressed ${pressedAt} ms after the close)`);
  // the gate answers once the page is free: nothing unsaved, so the app closes; an update put off
  // as Later installs at that close (the app stays closed)
  const code = await app.waitExit(120000);
  const lines = updateLog().trim();
  say(`the app ended: exit ${code}; update.log:\n${lines}`);
  say(`dpkg: ${pkg} ${dpkgVersion(pkg)}; requests at the feed: ${served.seen.map(r => r.url).join(', ')}`);
  await app.s.end().catch(() => {});
  app = null;
  assert.equal(code, 0, 'the app ended at its close, exit 0');
  assert.ok(/installing .* at the close/.test(lines), 'the close that followed the Restart installed the update');
  assert.equal(dpkgVersion(pkg), `install ok installed|${N1}`, 'N+1 is installed');
});
