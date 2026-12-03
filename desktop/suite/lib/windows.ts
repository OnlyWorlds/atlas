/**
 * The app's top-level windows, read from outside by Win32 (EnumWindows), so a
 * hidden window is found too (Process.MainWindowHandle is zero for one), and
 * the close a person makes (WM_CLOSE to the window, what the title bar's X sends).
 */
import { spawnSync } from 'node:child_process';

const PS_TYPES = `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -TypeDefinition @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class OwWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  public static List<string> Of(uint want) {
    var o = new List<string>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == want) {
      var t = new StringBuilder(512); GetWindowText(h, t, 512); var c = new StringBuilder(256); GetClassName(h, c, 256);
      RECT r; GetWindowRect(h, out r); int ex = GetWindowLong(h, -20);
      o.Add(h.ToInt64() + "\\t" + c + "\\t" + (IsWindowVisible(h) ? 1 : 0) + "\\t" + (IsIconic(h) ? 1 : 0) + "\\t" + (r.R - r.L) + "x" + (r.B - r.T) + "@" + r.L + "," + r.T + "\\t" + ex + "\\t" + t); } return true; }, IntPtr.Zero);
    return o;
  }
}
"@
`;

export interface Win { hwnd: number; cls: string; visible: boolean; minimized: boolean; rect: string; area: number; exStyle: number; title: string }

function ps(body: string): string {
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', PS_TYPES + body], { encoding: 'utf8' });
  return r.stdout ?? '';
}

/** Every top-level window of a process (hidden ones included). */
export function windowsOf(pid: number): Win[] {
  return ps(`[OwWin]::Of(${pid}) | ForEach-Object { $_ }`).split(/\r?\n/).filter(Boolean).map(l => {
    const [h, cls, v, m, rect, ex, ...t] = l.split('\t');
    const [w, hgt] = rect.split('@')[0].split('x').map(Number);
    return { hwnd: Number(h), cls, visible: v === '1', minimized: m === '1', rect, area: Math.max(0, w) * Math.max(0, hgt), exStyle: Number(ex), title: t.join('\t') };
  });
}

/** The app's own windows: tao's window class, so not the single-instance plugin's or the event loop's own windows. */
export function appWindowsOf(pid: number): Win[] {
  return windowsOf(pid).filter(w => /^Window Class|tauri|^Tao/i.test(w.cls) && w.title !== '' && !/^Tao Thread Event Target/.test(w.cls));
}

export function foregroundWindow(): number {
  return Number(ps('[OwWin]::GetForegroundWindow().ToInt64()').trim());
}

/** WM_CLOSE to each of the process's app windows: the title bar's X, hidden window or not. */
export function postClose(pid: number): number {
  const wins = appWindowsOf(pid);
  const hs = wins.map(w => w.hwnd);
  if (hs.length) ps(hs.map(h => `[void][OwWin]::PostMessage([IntPtr]${h}, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)`).join('; '));
  return hs.length;
}
