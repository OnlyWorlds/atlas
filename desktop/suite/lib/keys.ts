/**
 * A key as the keyboard sends it, from outside the app: WM_KEYDOWN and WM_KEYUP posted by Win32 to
 * a window of the app's tree (the web view's own windows are children of the app's window, owned
 * by the web view's processes). Unlike a key sent over the debugging port, which reaches the page
 * only, a posted key goes through the web view's own keyboard handling, where its reload keys live.
 * No focus and no foreground are needed, so the hidden start takes it.
 */
import { spawnSync } from 'node:child_process';

const PS_TYPES = `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
if (-not ('OwKeys' -as [type])) { Add-Type -TypeDefinition @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class OwKeys {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr p, EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  static string Cls(IntPtr h) { var c = new StringBuilder(256); GetClassName(h, c, 256); return c.ToString(); }
  public static List<string> Tree(uint want) {
    var tops = new List<IntPtr>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == want) tops.Add(h); return true; }, IntPtr.Zero);
    var o = new List<string>();
    foreach (var t in tops) {
      o.Add(t.ToInt64() + "\\t" + Cls(t) + "\\t" + want + "\\t0");
      EnumChildWindows(t, (h, l) => { uint p; GetWindowThreadProcessId(h, out p); o.Add(h.ToInt64() + "\\t" + Cls(h) + "\\t" + p + "\\t" + t.ToInt64()); return true; }, IntPtr.Zero);
    }
    return o;
  }
}
"@ }
`;

function ps(body: string): string {
  return spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', PS_TYPES + body], { encoding: 'utf8' }).stdout ?? '';
}

export interface TreeWin { hwnd: number; cls: string; pid: number; top: number }

/** Every window of the app's tree: its top-level windows and all their children, whoever owns them. */
export function windowTreeOf(pid: number): TreeWin[] {
  return ps(`[OwKeys]::Tree(${pid}) | ForEach-Object { $_ }`).split(/\r?\n/).filter(Boolean).map(l => {
    const [h, cls, p, top] = l.split('\t');
    return { hwnd: Number(h), cls, pid: Number(p), top: Number(top) };
  });
}

/** The virtual-key codes and scan codes this suite presses. */
export const KEYS = { F5: { vk: 0x74, scan: 0x3f } } as const;

/** A key down and up, posted to one window (WM_KEYDOWN 0x100, WM_KEYUP 0x101, lParam as the keyboard sets it). */
export function postKey(hwnd: number, key: { vk: number; scan: number }): void {
  const down = 1 + key.scan * 0x10000;
  const up = down + 0xc0000000;
  ps(`[void][OwKeys]::PostMessage([IntPtr]${hwnd}, 0x0100, [IntPtr]${key.vk}, [IntPtr]${down}); [void][OwKeys]::PostMessage([IntPtr]${hwnd}, 0x0101, [IntPtr]${key.vk}, [IntPtr]([int64]${up}))`);
}

/** The same key, sent (SendMessage waits for the window to handle it). */
export function sendKey(hwnd: number, key: { vk: number; scan: number }): void {
  const down = 1 + key.scan * 0x10000;
  const up = down + 0xc0000000;
  ps(`[void][OwKeys]::SendMessage([IntPtr]${hwnd}, 0x0100, [IntPtr]${key.vk}, [IntPtr]${down}); [void][OwKeys]::SendMessage([IntPtr]${hwnd}, 0x0101, [IntPtr]${key.vk}, [IntPtr]([int64]${up}))`);
}
