// The update lock (an update read on Windows: the old app had left the process list and the installer's
// app check had found nothing, yet the write of the app's program 0.1 s later was refused, and NSIS
// asked Abort, Retry or Ignore of a person who was not there). Measured here, with no install: a small
// NSIS installer (nsis/lock-measure.nsi, compiled by the makensis Tauri downloads at its first
// installer build) opens a copy of a program for writing in each way it could, against each holder
// scripts/hold-file.mjs plants, and against the program running; then the File instruction's own
// write. Each row is printed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DESKTOP, TEMP, alive, sleep, waitFor } from '../lib.mjs';
import { holdFile } from '../../scripts/hold-file.mjs';
import { removeFolder } from '../../service/test/lib/links.mjs';

const MAKENSIS = join(process.env.LOCALAPPDATA ?? '', 'tauri', 'NSIS', 'makensis.exe');
const NSI = join(DESKTOP, 'bundle', 'test', 'nsis', 'lock-measure.nsi');
const skip = !existsSync(MAKENSIS) && `no makensis at ${MAKENSIS}: Tauri downloads it at its first installer build (npm run build:installer)`;

const work = existsSync(TEMP) ? mkdtempSync(join(TEMP, 'ow-b12-')) : '';
after(() => { if (work) removeFolder(work); });

/** The measuring installer, compiled once (with the hooks when `hooks`). */
function compile(name, hooks = false) {
  const payload = join(work, 'payload.txt');
  writeFileSync(payload, 'the update lock, measured\n');
  const out = join(work, name);
  const args = ['-V2', `-DOUTFILE=${out}`, `-DPAYLOAD=${payload}`, ...(hooks ? [`-DHOOKS=${join(DESKTOP, 'src-tauri', 'nsis', 'hooks.nsh')}`] : []), NSI];
  const r = spawnSync(MAKENSIS, args, { encoding: 'utf8' });
  assert.equal(r.status, 0, `makensis: ${r.stdout}\n${r.stderr}`);
  return out;
}

/** A fresh copy of a program (Node's own) to hold and open, in a folder of its own. */
function freshTarget() {
  const dir = mkdtempSync(join(work, 'case-'));
  const target = join(dir, 'OnlyWorlds.exe');
  copyFileSync(process.execPath, target);
  return target;
}

/** Runs the measuring installer on `target`; its lines as an object. */
function measure(exe, target, flags = []) {
  const log = target + '.log';
  const r = spawnSync(exe, [`/TARGET=${target}`, `/LOG=${log}`, ...flags], { encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, `the measuring installer exited ${r.status}`);
  const lines = Object.fromEntries(readFileSync(log, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => l.split('=')));
  return lines;
}

/** The program itself running from `target` for `ms`, by its pid; resolves once it runs. */
async function runFrom(target, ms) {
  const p = spawn(target, ['-e', `setTimeout(() => {}, ${ms})`], { stdio: 'ignore' });
  const exited = new Promise((r) => p.on('exit', r));
  await waitFor(() => alive(p.pid), 10000, 'the copy running');
  await sleep(500);
  return { pid: p.pid, exited, stop: async () => { if (alive(p.pid)) { try { process.kill(p.pid); } catch { /* gone */ } } await exited; } };
}

const HOLDERS = [
  ['nothing holds it', null],
  ['the program running from it (its image)', 'running'],
  ['mapped as an image, no process and no handle', 'image'],
  ['opened for reading, shared for reading only (no write sharing)', 'share-read'],
  ['opened for reading, shared with no one', 'share-none'],
  ['opened for reading, shared for reading and writing', 'share-readwrite'],
  ['mapped as data, no handle', 'map'],
];

/** Plants `how` on `target` for up to `seconds` (or until stopped); returns its stop. */
async function plant(how, target, seconds = 120) {
  if (!how) return async () => {};
  if (how === 'running') { const r = await runFrom(target, seconds * 1000); return r.stop; }
  const h = holdFile(target, seconds, { how });
  await h.held;
  return async () => { await h.stop(); };
}

test('each open of the program for writing, against each holder, measured', { skip }, async () => {
  const exe = compile('lock-measure.exe');
  const rows = [];
  for (const [label, how] of HOLDERS) {
    const target = freshTarget();
    const stop = await plant(how, target);
    let m;
    try { m = measure(exe, target, ['/FILE']); } finally { await stop(); }
    rows.push({ holder: label, ...m });
  }
  console.log('the update lock, measured:\n' + rows.map((r) => `  ${r.holder}\n    FileOpen a: ${r.fileopen_a} | CreateFileW as File (OPEN_EXISTING): ${r.createfile_as_file} | CreateFileW no sharing: ${r.createfile_no_share} | File (SetOverwrite try): ${r.file}`).join('\n'));
  // the control: with nothing holding it every open goes through, and File writes it
  assert.deepEqual(rows[0], { holder: HOLDERS[0][0], fileopen_a: 'opened', createfile_as_file: 'opened', createfile_no_share: 'opened', file: 'written' });
  for (const r of rows) for (const k of ['fileopen_a', 'createfile_as_file', 'createfile_no_share', 'file']) assert.ok(r[k], `${r.holder}: ${k} measured`);
});
