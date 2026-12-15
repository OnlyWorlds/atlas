# Presses the native folder dialog Chrome opens for showDirectoryPicker, then
# Chrome's own permission prompt, by UI Automation. Used once to measure what
# Chrome answers on a held file (contract §9.5); never part of the shell.
# Only the windows of the measured Chrome are read or pressed: the browser process
# that owns the tab titled $Title. Other programs (an Electron app is
# Chrome_WidgetWin too) are never touched.
param([Parameter(Mandatory)][string]$Folder, [Parameter(Mandatory)][string]$Title, [int]$TimeoutSec = 40)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
$ae = [System.Windows.Automation.AutomationElement]
$tree = [System.Windows.Automation.TreeScope]
$deadline = (Get-Date).AddSeconds($TimeoutSec)

function Find-All($root, $scope) { $root.FindAll($scope, [System.Windows.Automation.Condition]::TrueCondition) }

# The measured Chrome's browser process, by its tab's title.
$chromePid = $null
while (-not $chromePid -and (Get-Date) -lt $deadline) {
  foreach ($w in (Find-All $ae::RootElement $tree::Children)) {
    # Chrome's own window: its class, and the tab's title with Chrome's name after it
    if ($w.Current.ClassName -like 'Chrome_WidgetWin*' -and $w.Current.Name -like "$Title - Google Chrome*") { $chromePid = $w.Current.ProcessId; break }
  }
  if (-not $chromePid) { Start-Sleep -Milliseconds 300 }
}
if (-not $chromePid) { Write-Output 'no-chrome'; exit 3 }
function Chrome-Windows { Find-All $ae::RootElement $tree::Children | Where-Object { $_.Current.ProcessId -eq $chromePid } }

# 1. The folder dialog: a top-level window with a "Select Folder" button.
$dialog = $null
while (-not $dialog -and (Get-Date) -lt $deadline) {
  foreach ($w in (Chrome-Windows)) {
    $chrome = $w.Current.ClassName -like 'Chrome_WidgetWin*'
    $cands = @($w)
    if ($chrome) { $cands = @(Find-All $w $tree::Children) }
    foreach ($c in $cands) {
      if ($c.Current.ClassName -eq '#32770') { $dialog = $c; break }
    }
    if ($dialog) { break }
  }
  if (-not $dialog) { Start-Sleep -Milliseconds 300 }
}
if (-not $dialog) { Write-Output 'no-dialog'; exit 2 }
Write-Output "dialog: $($dialog.Current.Name)"
$edits = @($dialog.FindAll($tree::Descendants, (New-Object System.Windows.Automation.PropertyCondition($ae::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit))))
$folderEdit = $edits | Where-Object { $_.Current.AutomationId -eq '1152' } | Select-Object -First 1
if (-not $folderEdit) { $folderEdit = $edits | Where-Object { $_.Current.Name -eq 'Folder:' } | Select-Object -First 1 }
$folderEdit.SetFocus()
Start-Sleep -Milliseconds 300
# Typed, not set: the dialog reads its own keystrokes. Enter navigates into the folder.
[System.Windows.Forms.SendKeys]::SendWait($Folder)
Start-Sleep -Milliseconds 300
[System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
Start-Sleep -Milliseconds 1200
# Now inside it: an empty field selects the folder the dialog shows.
$folderEdit.SetFocus()
[System.Windows.Forms.SendKeys]::SendWait('^a{DEL}')
Start-Sleep -Milliseconds 300
[System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
Start-Sleep -Milliseconds 1200
$buttons = @($dialog.FindAll($tree::Descendants, (New-Object System.Windows.Automation.PropertyCondition($ae::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button))))
$select = $buttons | Where-Object { $_.Current.Name -match 'Select Folder|Select folder' } | Select-Object -First 1
# The first press navigates into a typed path; the next one selects it.
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class OwMouse {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);
  public static void Click(int x, int y) { SetCursorPos(x, y); mouse_event(2, 0, 0, 0, UIntPtr.Zero); mouse_event(4, 0, 0, 0, UIntPtr.Zero); }
}
'@
for ($i = 0; $i -lt 6; $i++) {
  try {
    $r = $select.Current.BoundingRectangle
    [OwMouse]::Click([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2))
  } catch { break }
  Start-Sleep -Milliseconds 900
  $still = $false
  try { $still = ($dialog.Current.ProcessId -gt 0) -and -not $dialog.Current.IsOffscreen } catch { $still = $false }
  if (-not $still) { break }
}
Write-Output 'folder chosen'

# 2. Chrome's prompt(s): press whatever button grants (upload/view, then edit).
$pressed = 0
$seen = @{}
$quietUntil = (Get-Date).AddSeconds(12)
while ((Get-Date) -lt $quietUntil) {
  $hit = $false
  foreach ($w in (Chrome-Windows)) {
    if ($w.Current.ClassName -notlike 'Chrome_WidgetWin*') { continue }
    $btns = @($w.FindAll($tree::Descendants, (New-Object System.Windows.Automation.PropertyCondition($ae::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button))))
    foreach ($b in $btns) {
      $n = $b.Current.Name
      if (-not $seen.ContainsKey($n)) { $seen[$n] = 1; Write-Output "seen button: '$n'" }
      if ($n -match '^(Edit files|Upload|View files|Allow|Allow on every visit|Allow this time)$') {
        Write-Output "pressing: $n"
        $r = $b.Current.BoundingRectangle
        [OwMouse]::Click([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2))
        $pressed++; $hit = $true; Start-Sleep -Milliseconds 800; break
      }
    }
    if ($hit) { break }
  }
  if (-not $hit) { Start-Sleep -Milliseconds 400 }
  if ($pressed -ge 2) { break }
}
Write-Output "prompts pressed: $pressed"
