// The update lock's plant: a file held by another process, as a scanner, an indexer or a process just
// gone can hold the app's program when the update's installer comes to write it. Windows PowerShell
// holds it (Node opens every file sharing read, write and delete, so it cannot plant this), in one of
// five ways:
//   share-read       opened for reading, shared for reading only: no write sharing (the default)
//   share-none       opened for reading, shared with no one
//   share-readwrite  opened for reading, shared for reading and writing (a holder that lets a writer in)
//   image            mapped as an image (LoadLibraryEx, LOAD_LIBRARY_AS_IMAGE_RESOURCE), no handle kept
//   map              mapped as data (a read-only view), no handle kept
// It holds for <seconds>; with --after-pid, until that process has ended and then <seconds> more.
// Each moment is printed as a line: `held <iso>`, `pid gone <iso>`, `let go <iso>`.
//   node desktop/scripts/hold-file.mjs <file> <seconds> [--after-pid <pid>] [--how <way>]
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

export const WAYS = ['share-read', 'share-none', 'share-readwrite', 'image', 'map'];

const PS = `
$ErrorActionPreference = 'Stop'
$path = $env:OW_HOLD_FILE
$how = $env:OW_HOLD_HOW
$ms = [int]$env:OW_HOLD_MS
$after = [int]$env:OW_HOLD_AFTER_PID
function Now { (Get-Date).ToUniversalTime().ToString('o') }
if ($how -eq 'image' -or $how -eq 'map') {
  Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class OwHold {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern IntPtr LoadLibraryExW(string f, IntPtr h, uint flags);
  [DllImport("kernel32.dll")] public static extern bool FreeLibrary(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateFileW(string f, uint a, uint s, IntPtr sa, uint c, uint fl, IntPtr t);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateFileMappingW(IntPtr h, IntPtr sa, uint p, uint hi, uint lo, IntPtr name);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr MapViewOfFile(IntPtr m, uint a, uint hi, uint lo, UIntPtr n);
  [DllImport("kernel32.dll")] public static extern bool UnmapViewOfFile(IntPtr v);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  // read access, shared with everyone, then the handle closed: only the view holds the file
  public static IntPtr Map(string f) {
    IntPtr h = CreateFileW(f, 0x80000000, 7, IntPtr.Zero, 3, 0, IntPtr.Zero);
    if (h == new IntPtr(-1)) return IntPtr.Zero;
    IntPtr m = CreateFileMappingW(h, IntPtr.Zero, 2, 0, 0, IntPtr.Zero);
    CloseHandle(h);
    if (m == IntPtr.Zero) return IntPtr.Zero;
    IntPtr v = MapViewOfFile(m, 4, 0, 0, UIntPtr.Zero);
    CloseHandle(m);
    return v;
  }
}
'@
}
$f = $null; $mod = [IntPtr]::Zero; $view = [IntPtr]::Zero
switch ($how) {
  'share-read' { $f = [IO.File]::Open($path, 'Open', 'Read', 'Read') }
  'share-none' { $f = [IO.File]::Open($path, 'Open', 'Read', 'None') }
  'share-readwrite' { $f = [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite') }
  'image' {
    # LOAD_LIBRARY_AS_IMAGE_RESOURCE (0x20): mapped as an image; the loader closes its handle to the file
    $mod = [OwHold]::LoadLibraryExW($path, [IntPtr]::Zero, 0x20)
    if ($mod -eq [IntPtr]::Zero) { throw "LoadLibraryEx refused: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())" }
  }
  'map' {
    $view = [OwHold]::Map($path)
    if ($view -eq [IntPtr]::Zero) { throw "the mapping was refused: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())" }
  }
  default { throw "no such way: $how" }
}
"held $(Now)"
if ($after -gt 0) {
  $p = Get-Process -Id $after -ErrorAction SilentlyContinue
  if ($p) { $p.WaitForExit() }
  "pid gone $(Now)"
}
Start-Sleep -Milliseconds $ms
if ($f) { $f.Close() }
if ($mod -ne [IntPtr]::Zero) { [void][OwHold]::FreeLibrary($mod) }
if ($view -ne [IntPtr]::Zero) { [void][OwHold]::UnmapViewOfFile($view) }
"let go $(Now)"
`;

/**
 * Holds `file` from a separate Windows PowerShell process. `held` resolves once it holds (rejects when
 * the hold was refused), `letGo` with the time it let go; `stop()` ends the holder by its own pid.
 */
export function holdFile(file, seconds, { afterPid = 0, how = 'share-read' } = {}) {
  if (!WAYS.includes(how)) throw new Error(`no such way: ${how}`);
  const child = spawn('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(PS, 'utf16le').toString('base64')], {
    env: { ...process.env, OW_HOLD_FILE: resolve(file), OW_HOLD_HOW: how, OW_HOLD_MS: String(Math.round(seconds * 1000)), OW_HOLD_AFTER_PID: String(afterPid) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const times = {};
  let out = '';
  let err = '';
  const waiters = { held: [], letGo: [] };
  const settle = () => {
    if (times.held) waiters.held.splice(0).forEach(([res]) => res(times.held));
    if (times.letGo) waiters.letGo.splice(0).forEach(([res]) => res(times.letGo));
  };
  child.stdout.on('data', (d) => {
    out += String(d);
    for (const [key, word] of [['held', 'held '], ['pidGone', 'pid gone '], ['letGo', 'let go ']]) {
      const m = new RegExp(`^${word}(\\S+)`, 'm').exec(out);
      if (m && !times[key]) times[key] = m[1];
    }
    settle();
  });
  child.stderr.on('data', (d) => { err += String(d); });
  const exited = new Promise((res) => child.on('exit', (code) => {
    const why = new Error(`the holder ended (exit ${code}) before it ${times.held ? 'let go' : 'held'}: ${err.trim()}`);
    for (const k of ['held', 'letGo']) waiters[k].splice(0).forEach(([, rej]) => rej(why));
    res(code);
  }));
  const wait = (k) => (times[k] ? Promise.resolve(times[k]) : new Promise((res, rej) => waiters[k].push([res, rej])));
  const held = wait('held');
  const letGo = wait('letGo');
  // a holder stopped early rejects both: never an unhandled rejection where only one is awaited
  held.catch(() => {});
  letGo.catch(() => {});
  return {
    pid: child.pid,
    times,
    held,
    letGo,
    exited,
    stop: () => { if (child.exitCode === null) { try { process.kill(child.pid); } catch { /* gone */ } } return exited; },
  };
}

// run as a command (no import.meta: the shipped specs import this file, and Playwright's transform
// turns an .mjs into CommonJS, where import.meta does not exist)
if (/[\\/]hold-file\.mjs$/i.test(process.argv[1] ?? '')) {
  const [file, seconds, ...rest] = process.argv.slice(2);
  if (!file || !seconds) { console.log('node desktop/scripts/hold-file.mjs <file> <seconds> [--after-pid <pid>] [--how <way>]'); process.exit(2); }
  const opt = (name) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : undefined; };
  const h = holdFile(file, Number(seconds), { afterPid: Number(opt('--after-pid') || 0), how: opt('--how') || 'share-read' });
  h.held.then((t) => console.log(`held ${t}`), (e) => { console.error(e.message); process.exitCode = 1; });
  h.letGo.then((t) => { if (h.times.pidGone) console.log(`pid gone ${h.times.pidGone}`); console.log(`let go ${t}`); }, () => {});
}
