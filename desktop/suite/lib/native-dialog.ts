/** The shell's own native dialogs (a message box of the app's process), read and pressed by UI Automation. */
import { spawnSync } from 'node:child_process';

/**
 * The dialogs of a process. By default each dialog's texts are its Text controls' names, as before
 * `a950afbc`. With `statics` (the confirm case only, gate 3's NOTE-Z) every Static control is read
 * too, by its name or, where UI Automation gives none, by WM_GETTEXT; the C# for that is compiled
 * only when such a Static is met, never on every poll.
 */
const PS_FIND = (pid: number, statics: boolean) => `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$ae = [System.Windows.Automation.AutomationElement]
# a Static control UI Automation gives no name is read by WM_GETTEXT (the owner's visible run read "")
function TextOf($e) {
  $n = $e.Current.Name
  if ($n) { return $n }
  if ($e.Current.ClassName -ne 'Static') { return '' }
  $h = $e.Current.NativeWindowHandle
  if (-not $h) { return '' }
  if (-not ('OwDlg.U' -as [type])) { Add-Type -Namespace OwDlg -Name U -MemberDefinition '[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, System.Text.StringBuilder l); [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, IntPtr l);' }
  $len = [OwDlg.U]::SendMessage([IntPtr]$h, 0x000E, [IntPtr]::Zero, [IntPtr]::Zero).ToInt32()
  if ($len -le 0) { return '' }
  $sb = New-Object System.Text.StringBuilder ($len + 1)
  [void][OwDlg.U]::SendMessage([IntPtr]$h, 0x000D, [IntPtr]($len + 1), $sb)
  return $sb.ToString()
}
$cond = New-Object System.Windows.Automation.PropertyCondition($ae::ProcessIdProperty, ${pid})
$wins = $ae::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)
$out = @()
foreach ($w in $wins) {
  foreach ($d in @($w) + @($w.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition))) {
    if ($d.Current.ClassName -ne '#32770') { continue }
    ${statics
    // the text controls, and every Static control (a message box's text is one), by name or by WM_GETTEXT
    ? "$texts = @($d.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition) | Where-Object { $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Text -or $_.Current.ClassName -eq 'Static' } | ForEach-Object { TextOf $_ } | Where-Object { $_ })"
    // as before a950afbc: the Text controls' names
    : "$texts = @($d.FindAll([System.Windows.Automation.TreeScope]::Descendants, (New-Object System.Windows.Automation.PropertyCondition($ae::ControlTypeProperty, [System.Windows.Automation.ControlType]::Text))) | ForEach-Object { $_.Current.Name })"}
    # a task dialog's command buttons are panes of class CCPushButton; a message box's are buttons
    $buttons = @($d.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition) | Where-Object { $_.Current.ClassName -eq 'CCPushButton' -or $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button } | ForEach-Object { $_.Current.Name })
    $out += [pscustomobject]@{ title = $d.Current.Name; texts = $texts; buttons = $buttons }
  }
}
ConvertTo-Json -InputObject @($out) -Depth 4 -Compress
`;

export interface NativeDialog { title: string; texts: string[]; buttons: string[] }

/**
 * The shell's own message boxes and prompt by Win32 (the owner's visible run): UI Automation reads a MessageBoxW
 * (confirm, alert) and the prompt with their title and, by WM_GETTEXT, their text, but lists none of their buttons
 * or fields, so a press or a typing by UI Automation finds nothing. Here each dialog (#32770) of the process is
 * walked by EnumWindows and EnumChildWindows: a Button's words are read by WM_GETTEXT ('&' dropped), a press is
 * WM_COMMAND to the dialog with the button's control id, and the prompt's field is set by WM_SETTEXT (no focus,
 * no keystroke).
 */
const PS_W32 = (pid: number, op: { press: string } | { type: string } | null) => `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
if (-not ('OwW32' -as [type])) { Add-Type -TypeDefinition @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class OwW32 {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, StringBuilder l);
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, string l);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
  static string Cls(IntPtr h) { var s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
  static string Text(IntPtr h) {
    int n = SendMessage(h, 0x000E, IntPtr.Zero, IntPtr.Zero).ToInt32();
    if (n <= 0) return "";
    var s = new StringBuilder(n + 1); SendMessage(h, 0x000D, (IntPtr)(n + 1), s);
    return s.ToString().Replace("&", "");
  }
  // [dialog, control] for each child of that class of each dialog the process owns
  static List<IntPtr[]> All(uint pid, string cls = "Button") {
    var dialogs = new List<IntPtr>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid && Cls(h) == "#32770") dialogs.Add(h); return true; }, IntPtr.Zero);
    var out_ = new List<IntPtr[]>();
    foreach (var d in dialogs) EnumChildWindows(d, (h, l) => { if (Cls(h) == cls) out_.Add(new[] { d, h }); return true; }, IntPtr.Zero);
    return out_;
  }
  public static string[] Buttons(uint pid) { var r = new List<string>(); foreach (var x in All(pid)) r.Add(Text(x[1])); return r.ToArray(); }
  public static bool Press(uint pid, string name) {
    foreach (var x in All(pid)) {
      if (Text(x[1]) != name) continue;
      SendMessage(x[0], 0x0111, (IntPtr)(GetDlgCtrlID(x[1]) & 0xFFFF), x[1]);
      return true;
    }
    return false;
  }
  // the text field of the process's dialog (a prompt): its text set by WM_SETTEXT
  public static bool Type(uint pid, string text) {
    foreach (var x in All(pid, "Edit")) { SendMessage(x[1], 0x000C, IntPtr.Zero, text); return true; }
    return false;
  }
}
'@ }
${op === null
    ? `ConvertTo-Json -InputObject @([OwW32]::Buttons(${pid})) -Compress`
    : 'press' in op
      ? `if ([OwW32]::Press(${pid}, '${op.press.replace(/'/g, "''")}')) { 'pressed' } else { 'none' }`
      : `if ([OwW32]::Type(${pid}, '${op.type.replace(/'/g, "''")}')) { 'typed' } else { 'none' }`}
`;

/** The words of every button of the process's dialogs, by Win32 (see PS_W32). */
export function win32Buttons(pid: number): string[] {
  const r = spawnSync('powershell', ['-NoProfile', '-Command', PS_W32(pid, null)], { encoding: 'utf8' });
  try { const v = JSON.parse(r.stdout.trim() || '[]'); return Array.isArray(v) ? v : [v]; } catch { return []; }
}

/** Presses the button of that name in the process's dialog by Win32 (see PS_W32). */
export function win32Press(pid: number, button: string): boolean {
  return spawnSync('powershell', ['-NoProfile', '-Command', PS_W32(pid, { press: button })], { encoding: 'utf8' }).stdout.includes('pressed');
}

/** Types into the text field of the process's dialog by Win32 (see PS_W32): no keystroke. */
export function win32Type(pid: number, text: string): boolean {
  return spawnSync('powershell', ['-NoProfile', '-Command', PS_W32(pid, { type: text })], { encoding: 'utf8' }).stdout.includes('typed');
}

export function dialogsOf(pid: number, statics = false): NativeDialog[] {
  const r = spawnSync('powershell', ['-NoProfile', '-Command', PS_FIND(pid, statics)], { encoding: 'utf8' });
  let out: NativeDialog[];
  try { out = (JSON.parse(r.stdout.trim() || '[]') as NativeDialog[]).map(d => ({ ...d, texts: d.texts ?? [], buttons: d.buttons ?? [] })); } catch { return []; }
  // A message box's buttons are not in UI Automation's tree: read by Win32 when it lists none (PS_W32).
  if (statics && out.length && out[0].buttons.length === 0) out[0] = { ...out[0], buttons: win32Buttons(pid) };
  return out;
}

/**
 * The process's first dialog, as soon as one is seen (as before `a950afbc`). With `settled` (the
 * confirm case only, gate 3's NOTE-Z) its Static controls are read too, and the dialog is answered
 * once it has settled: its buttons there and a text that is not empty (the owner's visible run found
 * the dialog titled before its text could be read). At the time limit, the last dialog seen is
 * answered as it was, so the case's own assert says what was read.
 */
export async function waitDialog(pid: number, ms = 30000, opts: { settled?: boolean } = {}): Promise<NativeDialog> {
  const until = Date.now() + ms;
  let last: NativeDialog | null = null;
  while (Date.now() < until) {
    const d = dialogsOf(pid, opts.settled === true);
    if (d.length) {
      last = d[0];
      if (!opts.settled || (last.buttons.length > 0 && last.texts.join('').trim() !== '')) return last;
    }
    await new Promise(r => setTimeout(r, 400));
  }
  if (last) return last;
  throw new Error(`no native dialog from process ${pid} within ${ms} ms`);
}

/** Presses the button of that name in the process's dialog (keyboard-free: InvokePattern). */
export function pressDialog(pid: number, button: string): boolean {
  const ps = `
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$ae = [System.Windows.Automation.AutomationElement]
$cond = New-Object System.Windows.Automation.PropertyCondition($ae::ProcessIdProperty, ${pid})
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class OwDlgMsg { [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l); }
'@
foreach ($w in $ae::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)) {
  foreach ($b in $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
    if (($b.Current.ClassName -ne 'CCPushButton') -and ($b.Current.ControlType -ne [System.Windows.Automation.ControlType]::Button)) { continue }
    if ($b.Current.Name -ne '${button.replace(/'/g, "''")}') { continue }
    # a task dialog's command button: TDM_CLICK_BUTTON (WM_USER+102) to the dialog, with the button's id (no focus, no keystroke)
    if ($b.Current.AutomationId -match '^CommandButton_([0-9]+)$') {
      $id = [int]$Matches[1]
      $d = $b; $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
      while ($d -and $d.Current.ClassName -ne '#32770') { $d = $walker.GetParent($d) }
      if ($d) { [void][OwDlgMsg]::SendMessage([IntPtr]$d.Current.NativeWindowHandle, 0x0466, [IntPtr]$id, [IntPtr]::Zero); 'pressed'; exit 0 }
    }
    $p = $null
    if ($b.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke(); 'pressed'; exit 0 }
    'not-pressable'; exit 0
  }
}
'none'`;
  if (spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).stdout.includes('pressed')) return true;
  // A message box's buttons are not in UI Automation's tree: pressed by Win32 (PS_W32).
  return win32Press(pid, button);
}

/** The process's main window title, as the task bar shows it. */
export function windowTitle(pid: number): string {
  return spawnSync('powershell', ['-NoProfile', '-Command', `[Console]::OutputEncoding = [Text.Encoding]::UTF8; (Get-Process -Id ${pid}).MainWindowTitle`], { encoding: 'utf8' }).stdout.trim();
}

/** The process that owns the foreground window. */
export function foregroundPid(): number {
  const ps = `Add-Type @'
using System; using System.Runtime.InteropServices;
public static class OwFg { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p); }
'@
$p = 0; [void][OwFg]::GetWindowThreadProcessId([OwFg]::GetForegroundWindow(), [ref]$p); $p`;
  return Number(spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).stdout.trim());
}
