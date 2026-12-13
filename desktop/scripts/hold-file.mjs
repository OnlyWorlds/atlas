// The update lock's plant: a file held by another process, as a scanner, an indexer or a process just
// gone can hold the app's program when the update's installer comes to write it. Windows PowerShell
// holds it (Node opens every file sharing read, write and delete, so it cannot plant this), in one of
// seven ways:
//   share-read       opened for reading, shared for reading only: no write sharing (the default)
//   share-none       opened for reading, shared with no one
//   share-readwrite  opened for reading, shared for reading and writing (a holder that lets a writer in)
//   image            mapped as an image (LoadLibraryEx, LOAD_LIBRARY_AS_IMAGE_RESOURCE), no handle kept
//   image-view       an image section's view mapped by hand (SEC_IMAGE), no handle kept and no entry in
//                    the loader's list: as a program's image outlasts its process, the Restart Manager
//                    (the installer's app check, which shuts down what it lists) does not list it
//   map              mapped as data (a read-only view), no handle kept
//   dir-share-read   the file's folder opened for reading, shared for reading only: a rename inside it
//                    is refused (it opens the folder for writing), while the file itself is not held, so
//                    the Restart Manager, asked about the file, does not list it
// It holds for <seconds>; with --after-pid, until that process has ended and then <seconds> more.
// Each moment is printed as a line: `held <iso>`, `pid gone <iso>`, `let go <iso>`.
//   node desktop/scripts/hold-file.mjs <file> <seconds> [--after-pid <pid>] [--how <way>]
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

export const WAYS = ['share-read', 'share-none', 'share-readwrite', 'image', 'image-view', 'map', 'dir-share-read'];

const PS = `
$ErrorActionPreference = 'Stop'
$path = $env:OW_HOLD_FILE
$how = $env:OW_HOLD_HOW
$ms = [int]$env:OW_HOLD_MS
$after = [int]$env:OW_HOLD_AFTER_PID
function Now { (Get-Date).ToUniversalTime().ToString('o') }
if ($how -eq 'image' -or $how -eq 'image-view' -or $how -eq 'map' -or $how -eq 'dir-share-read') {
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
  public static void Close(IntPtr h) { CloseHandle(h); }
  // a folder: GENERIC_READ, FILE_SHARE_READ, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS
  public static IntPtr Dir(string d) { return CreateFileW(d, 0x80000000u, 1u, IntPtr.Zero, 3, 0x02000000u, IntPtr.Zero); }
  // read access, shared with everyone (image: SEC_IMAGE from a handle with read and execute, shared for
  // reading and deleting, as the loader maps a program), then every handle closed: only the view holds it
  public static IntPtr Map(string f, bool image) {
    IntPtr h = CreateFileW(f, image ? 0xA0000000u : 0x80000000u, image ? 5u : 7u, IntPtr.Zero, 3, 0, IntPtr.Zero);
    if (h == new IntPtr(-1)) return IntPtr.Zero;
    IntPtr m = CreateFileMappingW(h, IntPtr.Zero, image ? 0x1000002u : 2u, 0, 0, IntPtr.Zero);
    CloseHandle(h);
    if (m == IntPtr.Zero) return IntPtr.Zero;
    IntPtr v = MapViewOfFile(m, 4, 0, 0, UIntPtr.Zero);
    CloseHandle(m);
    return v;
  }
}
'@
}
$f = $null; $mod = [IntPtr]::Zero; $view = [IntPtr]::Zero; $dirh = [IntPtr]::Zero
switch ($how) {
  'share-read' { $f = [IO.File]::Open($path, 'Open', 'Read', 'Read') }
  'share-none' { $f = [IO.File]::Open($path, 'Open', 'Read', 'None') }
  'share-readwrite' { $f = [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite') }
  'image' {
    # LOAD_LIBRARY_AS_IMAGE_RESOURCE (0x20): mapped as an image; the loader closes its handle to the file
    $mod = [OwHold]::LoadLibraryExW($path, [IntPtr]::Zero, 0x20)
    if ($mod -eq [IntPtr]::Zero) { throw "LoadLibraryEx refused: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())" }
  }
  'image-view' {
    $view = [OwHold]::Map($path, $true)
    if ($view -eq [IntPtr]::Zero) { throw "the image mapping was refused: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())" }
  }
  'dir-share-read' {
    $dirh = [OwHold]::Dir([IO.Path]::GetDirectoryName($path))
    if ($dirh -eq [IntPtr](-1)) { throw "the folder was refused: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())" }
  }
  'map' {
    $view = [OwHold]::Map($path, $false)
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
if ($dirh -ne [IntPtr]::Zero) { [OwHold]::Close($dirh) }
"let go $(Now)"
`;

/**
 * Holds `file` from a separate Windows PowerShell process. `held` resolves once it holds (rejects when
 * the hold was refused), `letGo` with the time it let go; `stop()` ends the holder by its own pid.
 * On a console of its own, hidden (windowsHide, so CREATE_NO_WINDOW; measured: the holder alone on
 * its console): an installer's app check that shuts down what it lists sends a console's close to the
 * holder alone, never to the run that started it (the runner's first try ended its whole step). Node's
 * detached (DETACHED_PROCESS) is no use here: Windows PowerShell started so runs nothing at all.
 */
export function holdFile(file, seconds, { afterPid = 0, how = 'share-read' } = {}) {
  if (!WAYS.includes(how)) throw new Error(`no such way: ${how}`);
  const child = spawn('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(PS, 'utf16le').toString('base64')], {
    env: { ...process.env, OW_HOLD_FILE: resolve(file), OW_HOLD_HOW: how, OW_HOLD_MS: String(Math.round(seconds * 1000)), OW_HOLD_AFTER_PID: String(afterPid) },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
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
