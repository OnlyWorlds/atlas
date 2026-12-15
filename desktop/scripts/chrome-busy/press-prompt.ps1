# Grants Chrome's file permission prompt by UI Automation's Invoke: no mouse, no
# keystrokes. Only the windows of the measured Chrome are read: the browser
# process that owns the tab titled $Title; any other program is never touched.
param([Parameter(Mandatory)][string]$Title, [int]$TimeoutSec = 20)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$ae = [System.Windows.Automation.AutomationElement]
$tree = [System.Windows.Automation.TreeScope]
$deadline = (Get-Date).AddSeconds($TimeoutSec)
function Find-All($root, $scope) { $root.FindAll($scope, [System.Windows.Automation.Condition]::TrueCondition) }

$chromePid = $null
while (-not $chromePid -and (Get-Date) -lt $deadline) {
  foreach ($w in (Find-All $ae::RootElement $tree::Children)) {
    # Chrome's own window: its class, and the tab's title with Chrome's name after it
    if ($w.Current.ClassName -like 'Chrome_WidgetWin*' -and $w.Current.Name -like "$Title - Google Chrome*") { $chromePid = $w.Current.ProcessId; break }
  }
  if (-not $chromePid) { Start-Sleep -Milliseconds 300 }
}
if (-not $chromePid) { Write-Output 'no-chrome'; exit 3 }

$isButton = New-Object System.Windows.Automation.PropertyCondition($ae::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)
function Find-Grant {
  foreach ($w in (Find-All $ae::RootElement $tree::Children)) {
    if ($w.Current.ProcessId -ne $chromePid) { continue }
    foreach ($b in @($w.FindAll($tree::Descendants, $isButton))) {
      if ($b.Current.Name -match '^(Edit files|Allow|Allow on every visit|Allow this time|Save changes)$') { return $b }
    }
  }
  return $null
}
# A prompt ignores presses for a moment after it shows (Chrome's guard against a
# click meant for the page): wait, press, and press again while it is still there.
$pressed = 0
while ((Get-Date) -lt $deadline) {
  $b = Find-Grant
  if (-not $b) {
    if ($pressed -gt 0) { Write-Output "granted after $pressed press(es)"; exit 0 }
    Start-Sleep -Milliseconds 300; continue
  }
  Start-Sleep -Milliseconds 1200
  try {
    $n = $b.Current.Name
    $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    $pressed++
    Write-Output "pressed: $n"
  } catch { }
  Start-Sleep -Milliseconds 800
}
Write-Output ($(if ($pressed -gt 0) { "still shown after $pressed press(es)" } else { 'no-prompt' }))
exit 2
