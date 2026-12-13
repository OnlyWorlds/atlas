// The update lock (an update read on Windows: the old app had left the process list and the installer's
// app check had found nothing, yet the write of the app's program 0.1 s later was refused, and NSIS
// asked Abort, Retry or Ignore of a person who was not there). Measured here, with no install: a small
// NSIS installer (nsis/lock-measure.nsi, compiled by the makensis Tauri downloads at its first
// installer build) works on a copy of a program, against each holder scripts/hold-file.mjs plants and
// against the program running. For each holder, on a fresh copy each time:
//   the Restart Manager's list (what the installer's app check force-shuts down, silent or passive);
//   opens: FileOpen in append mode, CreateFileW as File opens (OPEN_EXISTING), CreateFileW unshared;
//   same-size end: that open, then the end of file set where it is (SetEndOfFile, FileEndOfFileInfo);
//   truncate: CreateFileW as File opens, TRUNCATE_EXISTING (empties the copy when it opens);
//   file: the File instruction's own write (SetOverwrite try: skipped with the error flag if refused);
//   rename: MoveFileExW to <name>.ow-old, no replace, then File at the original name.
// The copy's sha256 is read before the holder and after it lets go, every run. Each row is printed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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
const PAYLOAD = 'the update lock, measured\n';

/** The measuring installer, compiled once. */
function compile(name) {
  const payload = join(work, 'payload.txt');
  writeFileSync(payload, PAYLOAD);
  const out = join(work, name);
  const r = spawnSync(MAKENSIS, ['-V2', `-DOUTFILE=${out}`, `-DPAYLOAD=${payload}`, NSI], { encoding: 'utf8' });
  assert.equal(r.status, 0, `makensis: ${r.stdout}\n${r.stderr}`);
  return out;
}

const sha = (p) => (existsSync(p) ? createHash('sha256').update(readFileSync(p)).digest('hex') : 'absent');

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
  return Object.fromEntries(readFileSync(log, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => l.split('=')));
}

/** What the Restart Manager lists as using `file` (RmGetList: pid, name and type; reasons). */
const RM = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class OwRm {
  [StructLayout(LayoutKind.Sequential)] public struct FT { public uint lo, hi; }
  [StructLayout(LayoutKind.Sequential)] public struct UP { public int pid; public FT start; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct PI {
    public UP Process;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string app;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string svc;
    public int type; public int status; public int session; [MarshalAs(UnmanagedType.Bool)] public bool restartable;
  }
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmStartSession(out uint h, int f, StringBuilder key);
  [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint h);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmRegisterResources(uint h, uint nf, string[] files, uint na, IntPtr apps, uint ns, string[] svcs);
  [DllImport("rstrtmgr.dll")] static extern int RmGetList(uint h, out uint needed, ref uint n, [In, Out] PI[] info, ref uint reasons);
  public static string List(string path) {
    uint h; int r = RmStartSession(out h, 0, new StringBuilder(64)); if (r != 0) return "start " + r;
    try {
      r = RmRegisterResources(h, 1, new[] { path }, 0, IntPtr.Zero, 0, null); if (r != 0) return "register " + r;
      uint needed = 0, n = 0, reasons = 0;
      r = RmGetList(h, out needed, ref n, null, ref reasons);
      if (r == 0) return "none";
      var info = new PI[needed]; n = needed;
      RmGetList(h, out needed, ref n, info, ref reasons);
      var sb = new StringBuilder("lists " + n + " (reasons " + reasons + "):");
      for (int i = 0; i < n; i++) sb.Append(" " + info[i].app + " type " + info[i].type);
      return sb.ToString();
    } finally { RmEndSession(h); }
  }
}
'@
[OwRm]::List($env:OW_RM_FILE)
`;
const rmList = (file) => spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(RM, 'utf16le').toString('base64')], { encoding: 'utf8', env: { ...process.env, OW_RM_FILE: file } }).stdout.trim();

/** The program itself running from `target` for `ms`, by its pid; resolves once it runs. */
async function runFrom(target, ms) {
  const p = spawn(target, ['-e', `setTimeout(() => {}, ${ms})`], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise((r) => p.on('exit', r));
  await waitFor(() => alive(p.pid), 10000, 'the copy running');
  await sleep(1000);
  return { stop: async () => { if (alive(p.pid)) { try { process.kill(p.pid); } catch { /* gone */ } } await exited; } };
}

const HOLDERS = [
  ['nothing holds it', null],
  ['the program running from it (its image)', 'running'],
  ['mapped as an image by LoadLibraryEx, no handle', 'image'],
  ['an image view mapped by hand (SEC_IMAGE), no handle, no loader entry', 'image-view'],
  ['opened for reading, shared for reading only (no write sharing)', 'share-read'],
  ['opened for reading, shared with no one', 'share-none'],
  ['opened for reading, shared for reading and writing', 'share-readwrite'],
  ['mapped as data, no handle', 'map'],
];

/** Plants `how` on `target` for up to `seconds` (or until stopped); returns its stop. */
async function plant(how, target, seconds = 120) {
  if (!how) return async () => {};
  if (how === 'running') return (await runFrom(target, seconds * 1000)).stop;
  const h = holdFile(target, seconds, { how });
  await h.held;
  return async () => { await h.stop(); };
}

/** One run on a fresh copy under the holder: the installer's lines, and the copy's sha256 before and after. */
async function run(exe, how, flags, { rm = false } = {}) {
  const target = freshTarget();
  const before = sha(target);
  const stop = await plant(how, target);
  let m;
  let listed;
  try {
    if (rm) listed = rmList(target);
    m = measure(exe, target, flags);
  } finally { await stop(); }
  return { ...m, listed, same: sha(target) === before, now: sha(target), before, old: sha(target + '.ow-old'), payload: sha(target) === createHash('sha256').update(PAYLOAD).digest('hex') };
}

test('each way to the program\'s write, against each holder, measured, with the sha256 before and after', { skip }, async () => {
  const exe = compile('lock-measure.exe');
  const rows = [];
  for (const [label, how] of HOLDERS) {
    const opens = await run(exe, how, [], { rm: true });
    const same = await run(exe, how, ['/SAMESIZE']);
    const trunc = await run(exe, how, ['/TRUNCATE']);
    const file = await run(exe, how, ['/FILE']);
    const ren = await run(exe, how, ['/RENAME', '/FILE']);
    const row = {
      holder: label,
      rm: opens.listed,
      fileopen_a: opens.fileopen_a, as_file: opens.createfile_as_file, no_share: opens.createfile_no_share, opens_same: opens.same,
      samesize: `${same.samesize_open}; SetEndOfFile ${same.samesize_seteof ?? '-'}; FileEndOfFileInfo ${same.samesize_eofinfo ?? '-'}`, samesize_same: same.same,
      truncate: trunc.createfile_truncate, truncate_same: trunc.same,
      file: file.file,
      rename: ren.rename, rename_then_file: ren.file, ow_old_is_original: ren.old === ren.before, original_name_is_new: ren.payload,
      // the sha256s (first 16 hex): the copy before every run, and after the opens, the same-size end and the truncate
      sha: { before: opens.before.slice(0, 16), opens: opens.now.slice(0, 16), samesize: same.now.slice(0, 16), truncate: trunc.now.slice(0, 16), ow_old: ren.old.slice(0, 16) },
    };
    rows.push(row);
    console.log(JSON.stringify(row));
  }
  console.log('the update lock, measured:\n' + rows.map((r) => [
    `  ${r.holder}`,
    `    Restart Manager: ${r.rm}`,
    `    FileOpen a: ${r.fileopen_a} | CreateFileW as File (OPEN_EXISTING): ${r.as_file} | CreateFileW no sharing: ${r.no_share} | sha256 the same after: ${r.opens_same}`,
    `    same-size end: ${r.samesize} | sha256 the same after: ${r.samesize_same}`,
    `    truncating open: ${r.truncate} | sha256 the same after: ${r.truncate_same}`,
    `    File (SetOverwrite try): ${r.file}`,
    `    rename aside: ${r.rename} | then File: ${r.rename_then_file} | .ow-old byte for byte the original: ${r.ow_old_is_original} | the new program at the name: ${r.original_name_is_new}`,
    `    sha256: before ${r.sha.before} | after the opens ${r.sha.opens} | after the same-size end ${r.sha.samesize} | after the truncate ${r.sha.truncate} | .ow-old ${r.sha.ow_old}`,
  ].join('\n')).join('\n'));
  // the control: nothing holds it, every way goes through, and nothing changes the file but a write
  const c = rows[0];
  assert.equal(c.rm, 'none');
  assert.equal(c.fileopen_a, 'opened');
  assert.equal(c.file, 'written');
  assert.equal(c.opens_same, true);
  assert.equal(c.samesize_same, true);
  assert.equal(c.rename, 'renamed');
  assert.equal(c.rename_then_file, 'written');
  // the opens and the same-size end never change the file, under any holder
  for (const r of rows) assert.equal(r.opens_same && r.samesize_same, true, `${r.holder}: the file changed`);
});
