/**
 * Keys and dialogs read from outside the app by Win32.
 * - `postKey`: WM_KEYDOWN and WM_KEYUP posted to a window of the app's tree (the web view's own
 *   windows are children of the app's window, owned by the web view's processes). A key sent over
 *   the debugging port reaches the page only; a posted key goes through the web view's keyboard
 *   handling as the keyboard's does, and reaches the page as a trusted event once the page has
 *   focus. No foreground is needed, so the hidden start takes it. Its modifiers are not posted (the
 *   keyboard's state is read at the key), so only a key alone (F5, Escape) goes this way.
 * - `sendInputKey`: the keyboard itself (SendInput) into the app's window brought to the
 *   foreground: a visible window only (`OW_SUITE_VISIBLE=1`, the owner's run).
 * - `dialogWindows`: the process's dialogs (#32770) and their window style.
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
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] public struct INPUT { [FieldOffset(0)] public uint type; [FieldOffset(8)] public KEYBDINPUT ki; [FieldOffset(8)] public long pad0; [FieldOffset(16)] public long pad1; [FieldOffset(24)] public long pad2; [FieldOffset(32)] public long pad3; }
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
  static string Cls(IntPtr h) { var c = new StringBuilder(256); GetClassName(h, c, 256); return c.ToString(); }
  static List<IntPtr> Tops(uint want) {
    var tops = new List<IntPtr>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == want) tops.Add(h); return true; }, IntPtr.Zero);
    return tops;
  }
  public static List<string> Tree(uint want) {
    var o = new List<string>();
    foreach (var t in Tops(want)) {
      o.Add(t.ToInt64() + "\\t" + Cls(t) + "\\t" + want + "\\t0");
      EnumChildWindows(t, (h, l) => { uint p; GetWindowThreadProcessId(h, out p); o.Add(h.ToInt64() + "\\t" + Cls(h) + "\\t" + p + "\\t" + t.ToInt64()); return true; }, IntPtr.Zero);
    }
    return o;
  }
  public static List<string> Dialogs(uint want) {
    var o = new List<string>();
    foreach (var t in Tops(want)) if (Cls(t) == "#32770") o.Add(t.ToInt64() + "\\t" + GetWindowLong(t, -16) + "\\t" + (IsWindowVisible(t) ? 1 : 0));
    return o;
  }
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  // a task dialog's button pressed (TDM_CLICK_BUTTON, WM_USER+102), then after ms the close the title bar's X sends to the app's window
  public static string PressThenClose(uint want, int button, int ms) {
    var tops = Tops(want);
    int pressed = 0, closed = 0;
    foreach (var t in tops) if (Cls(t) == "#32770") { SendMessage(t, 0x0466, (IntPtr)button, IntPtr.Zero); pressed++; }
    System.Threading.Thread.Sleep(ms);
    foreach (var t in tops) if (Cls(t) == "Tauri Window") { PostMessage(t, 0x0010, IntPtr.Zero, IntPtr.Zero); closed++; }
    return pressed + " " + closed;
  }
  public static uint Press(IntPtr window, ushort vk) {
    SetForegroundWindow(window);
    System.Threading.Thread.Sleep(300);
    // the key goes only to the app's own window: never sent when another window has the keyboard
    if (GetForegroundWindow() != window) return 0;
    var i = new INPUT[2];
    i[0].type = 1; i[0].ki.wVk = vk;
    i[1].type = 1; i[1].ki.wVk = vk; i[1].ki.dwFlags = 2;
    return SendInput(2, i, Marshal.SizeOf(typeof(INPUT)));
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
export const KEYS = { F5: { vk: 0x74, scan: 0x3f }, ESCAPE: { vk: 0x1b, scan: 0x01 } } as const;

/** A key down and up, posted to one window (WM_KEYDOWN 0x100, WM_KEYUP 0x101, lParam as the keyboard sets it). */
export function postKey(hwnd: number, key: { vk: number; scan: number }): void {
  const down = 1 + key.scan * 0x10000;
  const up = down + 0xc0000000;
  ps(`[void][OwKeys]::PostMessage([IntPtr]${hwnd}, 0x0100, [IntPtr]${key.vk}, [IntPtr]${down}); [void][OwKeys]::PostMessage([IntPtr]${hwnd}, 0x0101, [IntPtr]${key.vk}, [IntPtr]([int64]${up}))`);
}

/** A message posted to one window (the title bar's X is WM_SYSCOMMAND 0x112 with SC_CLOSE 0xF060). */
export function postMessage(hwnd: number, msg: number, wparam: number, lparam = 0): void {
  ps(`[void][OwKeys]::PostMessage([IntPtr]${hwnd}, ${msg}, [IntPtr]${wparam}, [IntPtr]${lparam})`);
}

/**
 * The keyboard's own key, into the app's top-level window brought to the foreground (a visible window only).
 * Sends nothing, and returns 0, when the window did not take the foreground: a real key never reaches another program.
 */
export function sendInputKey(hwnd: number, key: { vk: number }): number {
  return Number(ps(`[OwKeys]::Press([IntPtr]${hwnd}, ${key.vk})`).trim());
}

/**
 * The update offer's Restart (its task dialog's button 1001, `dialogs.rs` ID_YES) pressed, then `ms` later
 * WM_CLOSE to the app's window, in one PowerShell run so the close lands inside the gate the press starts.
 * Returns how many dialogs were pressed and windows closed.
 */
export function pressRestartThenClose(pid: number, ms = 500): { pressed: number; closed: number } {
  const [pressed, closed] = ps(`[OwKeys]::PressThenClose(${pid}, 1001, ${ms})`).trim().split(' ').map(Number);
  return { pressed: pressed || 0, closed: closed || 0 };
}

export interface DialogWin { hwnd: number; style: number; visible: boolean }

/** The process's dialog windows (#32770: a task dialog, a message box), with their window style. */
export function dialogWindows(pid: number): DialogWin[] {
  return ps(`[OwKeys]::Dialogs(${pid}) | ForEach-Object { $_ }`).split(/\r?\n/).filter(Boolean).map(l => {
    const [h, style, v] = l.split('\t');
    return { hwnd: Number(h), style: Number(style) >>> 0, visible: v === '1' };
  });
}

/** WS_SYSMENU: the title bar has its system menu, its icon and its X. */
export const WS_SYSMENU = 0x00080000;
