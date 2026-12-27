/**
 * Job 2's Windows suite: the test build of the window (desktop/out/test), with the service's test
 * build beside it, started hidden from outside. Each run has a sandbox of its own under TEMP (the
 * service's data folder, its pipe suffix, a stand-in home and PATH for Connect), so no window, icon
 * or dialog ever shows, the person's own service pipe is never taken and the real AI apps' files are
 * never touched. Every process a run starts is stopped by its pid at the end.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Browser, type Page, expect } from 'playwright/test';
import { launchApp, freshDir, TOOLS_PORT, type App, type LaunchOpts } from '../lib/app';
import { DESKTOP } from '../lib/launch-md';
import { freshAtlas, makeFolderWorld } from '../lib/world';
import { pathToFileURL } from 'node:url';

/**
 * The service's own harness (its sandboxes, verbs, door client and bridge), driving the exe beside
 * the app. An ES module, loaded at run time as Node loads it (Playwright's own loader would turn it
 * into CommonJS): each spec calls `ready()` first.
 */
export const H: any = {};
export const nativeImport = new Function('u', 'return import(u)') as (u: string) => Promise<any>;
export async function ready() {
  if (!H.sandbox) Object.assign(H, await nativeImport(pathToFileURL(join(DESKTOP, 'service', 'test', 'lib', 'harness.mjs')).href));
}
export const WINDOW_ORIGIN = 'http://owwindow.localhost';
export const SERVICE_EXE = join(DESKTOP, 'out', 'test', 'onlyworlds-service.exe');

export interface Sandbox { name: string; dir: string; data: string; client: string; path: string; worlds: string; env: Record<string, string>; suffix: string; pids: Set<number> }

export interface Win {
  app: App;
  atlas: Page;
  chrome: Page;
  sb: Sandbox;
}

/** A sandbox for the service the window starts: the service harness's own (no tray, a pipe, a stand-in home). */
export function sandbox(name: string, extra: Record<string, string | undefined> = {}): Sandbox {
  const sb = H.sandbox(name, extra) as Sandbox;
  live.sandboxes.push(sb);
  return sb;
}

/** What a run started, so a run cut by its time limit still stops everything (each spec's afterEach). */
const live: { sandboxes: Sandbox[]; wins: Win[]; tools: Map<number, Browser> } = { sandboxes: [], wins: [], tools: new Map() };
/** The tools' own browser (the mapper's by its port), reached over its own port; null until a tool was pressed. Reached anew when that browser is another one. */
export async function toolsBrowser(port = TOOLS_PORT): Promise<Browser | null> {
  const had = live.tools.get(port);
  if (had?.isConnected()) return had;
  live.tools.delete(port);
  try {
    if (!(await fetch(`http://127.0.0.1:${port}/json/version`)).ok) return null;
    live.tools.set(port, await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 15000 }));
  } catch { /* not there yet */ }
  return live.tools.get(port) ?? null;
}
export async function leaveTools() {
  for (const b of live.tools.values()) await b.close().catch(() => {});
  live.tools.clear();
}
export async function cleanupAll() {
  await leaveTools();
  for (const w of live.wins.splice(0)) await w.app.kill().catch(() => {});
  for (const sb of live.sandboxes.splice(0)) await H.cleanup(sb).catch(() => {});
}

/** The `chrome` view's page, told apart from Atlas's by its address. */
export async function chromePage(browser: Browser, ms = 20000): Promise<Page> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    for (const ctx of browser.contexts()) for (const p of ctx.pages()) if (p.url().startsWith(WINDOW_ORIGIN + '/window/')) return p;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('no chrome page over the debugging port');
}

/** Starts the window's test build hidden, with the sandbox's service switches. */
export async function openWindow(sb: Sandbox, opts: LaunchOpts & { waitService?: boolean } = {}): Promise<Win> {
  const app = await launchApp({ ...opts, env: { ...sb.env, ...(opts.env ?? {}) } });
  const chrome = await chromePage(app.browser);
  const w = { app, atlas: app.page, chrome, sb };
  live.wins.push(w);
  if (opts.waitService !== false) await waitLook(w, 'on', 30000);
  return w;
}

/** Ends the window (its close request) and everything of the sandbox's, by pid. */
export async function closeAll(w: Win | null, sb?: Sandbox) {
  if (w) {
    await w.app.close().catch(() => w.app.kill());
    live.wins.splice(live.wins.indexOf(w), 1);
  }
  await H.cleanup(sb ?? w!.sb);
}

export async function panelState(chrome: Page): Promise<any> {
  return chrome.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('panel_state'));
}
export async function waitLook(w: Win, look: string, ms = 20000) {
  await expect.poll(async () => (await panelState(w.chrome)).service.look, { timeout: ms, message: `the look ${look}` }).toBe(look);
}
/** The panel's words, as a person reads them. */
export async function words(chrome: Page, sel = 'body'): Promise<string> {
  return (await chrome.locator(sel).innerText()).replace(/\s+/g, ' ');
}
export async function sees(chrome: Page, sentences: string[], ms = 20000, sel = 'body') {
  let t = '';
  try {
    await expect.poll(async () => {
      t = await words(chrome, sel);
      return sentences.filter((s) => !t.includes(s));
    }, { timeout: ms, message: 'sentences missing from the panel' }).toEqual([]);
  } catch (e) {
    throw new Error(`${(e as Error).message}
--- the page read:
${t}`);
  }
}

/** An empty folder of the sandbox's: the test grant, which Atlas takes as its home folder. */
export function homeFolder(sb: Sandbox): string {
  const d = join(sb.dir, 'home');
  mkdirSync(d, { recursive: true });
  return d;
}
/** A copy of the service's practice world, as a folder of its own. */
export function practiceWorld(sb: Sandbox, name = 'practice'): string {
  return H.copyWorld(sb, name) as string;
}

/**
 * A world made in Atlas, by Atlas's own presses (the port's `makeFolderWorld`), in the test grant as
 * its home folder: Atlas opens it, and the shell learns it from Atlas. Answers its folder.
 */
export async function openGrantInAtlas(atlas: Page, grant: string, name = 'Practice'): Promise<string> {
  await freshAtlas(atlas);
  const made = await makeFolderWorld(atlas, name);
  await atlas.waitForFunction((n) => document.title.endsWith(n + ' · Atlas'), name, { timeout: 30000 });
  return join(grant, made.folder);
}

/** The window's own top-level window handle (hidden or not). */
export function windowHandle(pid: number): number {
  const out = ps(`[OwWin]::Top(${pid})`);
  return Number(out.trim().split(/\r?\n/)[0] || 0);
}

const PS = `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -TypeDefinition @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class OwWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr p, EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f);
  [DllImport("user32.dll")] public static extern bool AdjustWindowRectExForDpi(ref RECT r, int style, bool menu, int ex, uint dpi);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [StructLayout(LayoutKind.Explicit, Size=40)] public struct INPUT { [FieldOffset(0)] public uint type; [FieldOffset(8)] public ushort vk; [FieldOffset(12)] public uint flags; }
  [DllImport("user32.dll")] public static extern uint SendInput(uint n, INPUT[] i, int size);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  // one key pressed and let go as a keyboard does it, only while this window is the one in front
  public static string Key(IntPtr top, ushort vk) {
    if (GetForegroundWindow() != top) return "not in front";
    var i = new INPUT[2]; i[0].type = i[1].type = 1; i[0].vk = i[1].vk = vk; i[1].flags = 2;
    return SendInput(2, i, 40) == 2 ? "sent" : "refused";
  }
  [StructLayout(LayoutKind.Sequential)] public struct GUI { public int size, flags; public IntPtr active, focus, capture, menu, move, caret; public RECT r; }
  [DllImport("user32.dll")] public static extern bool GetGUIThreadInfo(uint thread, ref GUI g);
  // what the system has given the keyboard to: which of the window's views (topmost first) and of how many,
  // the window itself, no window at all, or another program's
  public static string Holder(IntPtr top) {
    var views = new List<IntPtr>();
    EnumChildWindows(top, (h, l) => { if (GetParent(h) == top) views.Add(h); return true; }, IntPtr.Zero);
    var g = new GUI(); g.size = Marshal.SizeOf(typeof(GUI)); uint pid;
    if (!GetGUIThreadInfo(GetWindowThreadProcessId(GetForegroundWindow(), out pid), ref g) || g.focus == IntPtr.Zero) return "none";
    for (var h = g.focus; h != IntPtr.Zero; h = GetParent(h)) { if (h == top) return "window"; if (views.Contains(h)) return views.IndexOf(h) + " " + views.Count; }
    return "another";
  }
  // the topmost view laid exactly on this rectangle, shown or hidden: its window asked to end
  public static void EndView(IntPtr top, int x, int y, int w, int h) {
    IntPtr view = IntPtr.Zero; var origin = new POINT(); ClientToScreen(top, ref origin);
    EnumChildWindows(top, (c, l) => { RECT r; GetWindowRect(c, out r);
      if (view == IntPtr.Zero && GetParent(c) == top && r.L - origin.X == x && r.T - origin.Y == y && r.R - r.L == w && r.B - r.T == h) view = c; return true; }, IntPtr.Zero);
    PostMessage(view, 0x0010, IntPtr.Zero, IntPtr.Zero);
  }
  public static string Top(uint want) {
    string found = "";
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == want) {
      var t = new StringBuilder(512); GetWindowText(h, t, 512); var c = new StringBuilder(256); GetClassName(h, c, 256);
      if (found == "" && t.Length > 0 && !c.ToString().StartsWith("Tao Thread")) found = h.ToInt64().ToString(); } return true; }, IntPtr.Zero);
    return found;
  }
  // the client size of the window, then each child web view host: class, left, top, width, height in client pixels
  public static List<string> Views(IntPtr top) {
    var o = new List<string>();
    RECT cr; GetClientRect(top, out cr); var origin = new POINT(); ClientToScreen(top, ref origin);
    o.Add("client\\t" + (cr.R - cr.L) + "\\t" + (cr.B - cr.T) + "\\t" + GetDpiForWindow(top));
    EnumChildWindows(top, (h, l) => {
      if (GetParent(h) != top) return true;
      var c = new StringBuilder(256); GetClassName(h, c, 256); RECT r; GetWindowRect(h, out r);
      o.Add(c + "\\t" + (r.L - origin.X) + "\\t" + (r.T - origin.Y) + "\\t" + (r.R - r.L) + "\\t" + (r.B - r.T) + "\\t" + (IsWindowVisible(h) ? 1 : 0) + "\\t" + ((GetWindowLong(h, -16) & 0x10000000) != 0 ? 1 : 0));
      return true; }, IntPtr.Zero);
    return o;
  }
  // the topmost view laid exactly on this rectangle, watched for a while: each turn of its shown mark, with
  // the machine's own clock in ms; the word ready once it is being watched
  public static void Turns(IntPtr top, int x, int y, int w, int h, int ms) {
    IntPtr view = IntPtr.Zero; var origin = new POINT(); ClientToScreen(top, ref origin);
    EnumChildWindows(top, (c, l) => { RECT r; GetWindowRect(c, out r);
      if (view == IntPtr.Zero && GetParent(c) == top && r.L - origin.X == x && r.T - origin.Y == y && r.R - r.L == w && r.B - r.T == h) view = c; return true; }, IntPtr.Zero);
    bool was = (GetWindowLong(view, -16) & 0x10000000) != 0;
    Console.WriteLine("ready"); Console.Out.Flush();
    var t = System.Diagnostics.Stopwatch.StartNew();
    while (t.ElapsedMilliseconds < ms) {
      bool now = (GetWindowLong(view, -16) & 0x10000000) != 0;
      if (now != was) { was = now; Console.WriteLine((now ? "shown " : "hidden ") + (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds); Console.Out.Flush(); }
      System.Threading.Thread.Sleep(1);
    }
  }
  // resizes the window so its client area is w by h device pixels (no activation, no showing)
  public static void Client(IntPtr top, int w, int h) {
    int style = GetWindowLong(top, -16), ex = GetWindowLong(top, -20);
    var r = new RECT { L = 0, T = 0, R = w, B = h };
    AdjustWindowRectExForDpi(ref r, style, false, ex, GetDpiForWindow(top));
    SetWindowPos(top, IntPtr.Zero, 0, 0, r.R - r.L, r.B - r.T, 0x0002 | 0x0004 | 0x0010);
  }
}
"@
`;
export function ps(body: string): string {
  // per-monitor aware (v2), so every size read or set is in the window's own device pixels
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', PS + '[void][OwWin]::SetProcessDpiAwarenessContext([IntPtr]-4); ' + body], { encoding: 'utf8', windowsHide: true });
  return r.stdout ?? '';
}

/** Watches the topmost view on a rectangle from outside for `ms`: `turns` answers each time it was shown or hidden. */
export async function watchTurns(hwnd: number, r: { x: number; y: number; width: number; height: number }, ms: number): Promise<{ turns: Promise<Array<{ shown: boolean; at: number }>> }> {
  const p = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', PS + `[void][OwWin]::SetProcessDpiAwarenessContext([IntPtr]-4); [OwWin]::Turns([IntPtr]${hwnd}, ${r.x}, ${r.y}, ${r.width}, ${r.height}, ${ms})`], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  let ready = () => {};
  const started = new Promise<void>((res) => { ready = res; });
  p.stdout.on('data', (d) => { out += d; if (out.includes('ready')) ready(); });
  const turns = new Promise<Array<{ shown: boolean; at: number }>>((res) => p.on('close', () => { ready(); res([...out.matchAll(/(shown|hidden) (\d+)/g)].map((m) => ({ shown: m[1] === 'shown', at: Number(m[2]) }))); }));
  await started;
  return { turns };
}

/** Ends the window of the topmost view on a rectangle and nothing else of it: what is left when a page closes itself. */
export function endView(hwnd: number, r: { x: number; y: number; width: number; height: number }) {
  ps(`[OwWin]::EndView([IntPtr]${hwnd}, ${r.x}, ${r.y}, ${r.width}, ${r.height})`);
}
/** A key of the keyboard's own (SendInput), to whatever holds the focus; `sent`, or why not. */
export function realKey(hwnd: number, vk: number): string {
  return ps(`[OwWin]::Key([IntPtr]${hwnd}, ${vk})`).trim();
}
/** What the system has given the keyboard to; a page's own word of it can be old. The views lie as they were made: the app's page, Atlas, the tool on top. */
export function keyboardAt(hwnd: number): string {
  const [i, n] = ps(`[OwWin]::Holder([IntPtr]${hwnd})`).trim().split(' ');
  return n === undefined ? i : ['the row', 'Atlas', 'the tool'][Number(n) - 1 - Number(i)] ?? `view ${i} of ${n}`;
}
export function frontWindow(): number {
  return Number(ps('[OwWin]::GetForegroundWindow()').trim());
}

/** The messages a window gets when it comes to the front (activated, then focused), posted from outside, so a hidden one is told as a shown one is. */
export function toFront(hwnd: number) {
  ps(`[void][OwWin]::PostMessage([IntPtr]${hwnd}, 0x0086, [IntPtr]1, [IntPtr]::Zero); [void][OwWin]::PostMessage([IntPtr]${hwnd}, 0x0007, [IntPtr]::Zero, [IntPtr]::Zero)`);
}

/** `shown`: the view's own mark, whether or not the window that holds it is shown. Topmost first. */
export interface ViewRect { cls: string; x: number; y: number; w: number; h: number; visible: boolean; shown: boolean }
/** The window's client size and the rectangles of its child web view hosts, read from outside. */
export function viewRects(hwnd: number): { client: { w: number; h: number; dpi: number }; views: ViewRect[] } {
  const lines = ps(`[OwWin]::Views([IntPtr]${hwnd}) | ForEach-Object { $_ }`).split(/\r?\n/).filter(Boolean);
  const [, cw, ch, dpi] = lines[0].split('\t');
  const views = lines.slice(1).map((l) => { const [cls, x, y, w, h, v, s] = l.split('\t'); return { cls, x: +x, y: +y, w: +w, h: +h, visible: v === '1', shown: s === '1' }; });
  return { client: { w: +cw, h: +ch, dpi: +dpi }, views };
}
export function setClientSize(hwnd: number, w: number, h: number) {
  ps(`[OwWin]::Client([IntPtr]${hwnd}, ${w}, ${h})`);
}
/** A shown window put at the screen's corner over every other, `w` by `h` device pixels with its frame, or as large as it is. */
export function putOnTop(hwnd: number, w?: number, h?: number) {
  ps(`[void][OwWin]::SetWindowPos([IntPtr]${hwnd}, [IntPtr]-1, 0, 0, ${w ?? 0}, ${h ?? 0}, ${w === undefined ? '0x0041' : '0x0040'})`);
}
/** What the screen shows where a window lies, as a PNG file: what a person sees, and no page's word for it. */
export function shotOfWindow(hwnd: number, file: string): string {
  return ps(`Add-Type -AssemblyName System.Drawing; $r = New-Object OwWin+RECT; [void][OwWin]::GetWindowRect([IntPtr]${hwnd}, [ref]$r); $b = New-Object System.Drawing.Bitmap ($r.R - $r.L), ($r.B - $r.T); $g = [System.Drawing.Graphics]::FromImage($b); $g.CopyFromScreen($r.L, $r.T, 0, 0, $b.Size); $b.Save('${file.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png); "$($b.Width) by $($b.Height)"`).trim();
}

/**
 * A part of the screen looked at for `ms`, some thirty times a second: each look that shows it lighter or darker than
 * the one before is kept as a PNG in `dir`. `ready` once it looks; `seen` answers when (the machine's clock), how light
 * (0 to 255), and the picture's name.
 */
export async function filmOf(hwnd: number, r: { x: number; y: number; width: number; height: number }, dir: string, name: string, ms: number): Promise<{ seen: Promise<Array<{ at: number; light: number; file: string }>> }> {
  const body = `Add-Type -AssemblyName System.Drawing; $o = New-Object OwWin+POINT; [void][OwWin]::ClientToScreen([IntPtr]${hwnd}, [ref]$o);
$kept = New-Object System.Collections.ArrayList; $last = -100; $t = [Diagnostics.Stopwatch]::StartNew(); [Console]::WriteLine('ready');
while ($t.ElapsedMilliseconds -lt ${ms}) {
  $at = [long]([DateTime]::UtcNow - [DateTime]'1970-01-01').TotalMilliseconds;
  $b = New-Object System.Drawing.Bitmap ${r.width}, ${r.height}; $g = [System.Drawing.Graphics]::FromImage($b); $g.CopyFromScreen($o.X + ${r.x}, $o.Y + ${r.y}, 0, 0, $b.Size); $g.Dispose();
  $s = 0; foreach ($i in 1..8) { foreach ($j in 1..8) { $c = $b.GetPixel([int](${r.width} * $i / 9), [int](${r.height} * $j / 9)); $s += ($c.R + $c.G + $c.B) / 3 } }; $light = [int]($s / 64);
  if ([Math]::Abs($light - $last) -gt 2) { [void]$kept.Add(@($at, $light, $b)); $last = $light } else { $b.Dispose() }
}
$n = 0; foreach ($k in $kept) { $n++; $f = '${name.replace(/'/g, '')}-' + $n.ToString('00') + '.png'; $k[2].Save((Join-Path '${dir.replace(/'/g, "''")}' $f), [System.Drawing.Imaging.ImageFormat]::Png); [Console]::WriteLine('seen ' + $k[0] + ' ' + $k[1] + ' ' + $f) }`;
  const p = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', PS + '[void][OwWin]::SetProcessDpiAwarenessContext([IntPtr]-4); ' + body], { windowsHide: true });
  let out = '';
  let ready = () => {};
  const started = new Promise<void>((res) => { ready = res; });
  p.stdout.on('data', (d) => { out += d; if (out.includes('ready')) ready(); });
  p.stderr.on('data', (d) => { out += d; });
  const seen = new Promise<Array<{ at: number; light: number; file: string }>>((res) => p.on('close', () => {
    ready();
    const all = [...out.matchAll(/seen (\d+) (\d+) (\S+)/g)].map((m) => ({ at: Number(m[1]), light: Number(m[2]), file: m[3] }));
    if (!all.length) console.log(`nothing was filmed: ${out}`);
    res(all);
  }));
  await started;
  return { seen };
}

/** Every file under a folder, for a search of its bytes. */
export function filesUnder(root: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    let names: string[] = [];
    try { names = readdirSync(d); } catch { return; }
    for (const n of names) {
      const f = join(d, n);
      let st;
      try { st = statSync(f); } catch { continue; }
      if (st.isDirectory()) walk(f); else out.push(f);
    }
  };
  walk(root);
  return out;
}
/** Files under `root` whose bytes hold `needle` (as UTF-8 or as UTF-16). */
export function filesHolding(root: string, needle: string): string[] {
  const a = Buffer.from(needle, 'utf8');
  const b = Buffer.from(needle, 'utf16le');
  return filesUnder(root).filter((f) => {
    try { const x = readFileSync(f); return x.includes(a) || x.includes(b); } catch { return false; }
  });
}

export function freshData(label = 'win'): string {
  return freshDir(label);
}
export { existsSync };
