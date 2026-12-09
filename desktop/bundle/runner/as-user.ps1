# Runs one program as the standard user the job made (the bundle job, section 6), with that user's own
# environment: USERPROFILE, LOCALAPPDATA, APPDATA, TEMP and TMP are set here from the user's own known
# folders. Started by bundle/runner/users.mjs through Start-Process -Credential -LoadUserProfile, which
# gives this script the user's environment and none of the caller's: the caller's GITHUB_ACTIONS,
# RUNNER_ENVIRONMENT, RUNNER_TEMP, CI and the run's own OW_ names come as -EnvB64 (base64 of a JSON
# object) and are set here (the runner's seventh run: the rows' guard read no GITHUB_ACTIONS). Exits
# with the program's exit code. Its standard output and error go to -Out.
#
# The program's arguments come as base64 of its whole command line, built by the caller with one
# function by CommandLineToArgvW's rules (code gate 5, note 1; before it a JSON list inside
# -ArgumentList's one command line lost its double quotes to Windows' parser: the runner's sixth run,
# and then a quoting here left backslashes before a quote as they were). The output goes to files, never pipes read to their end: a program
# that leaves a child running (the service's `launch`) hands it the pipes, and a read to the end then
# waits for that child.
#
# Its own failures are written to -Out too (code gate 5, S1): a program that cannot start, a parameter
# it could not bind (no parameter is mandatory, and what none took is caught, so PowerShell never
# stops at a prompt in the hidden window), each named before it exits 2.
param(
  [string]$Exe = '',
  [string]$LineB64 = '',
  [string]$EnvB64 = '',
  [string]$Cwd = '',
  [string]$Out = '',
  [Parameter(ValueFromRemainingArguments = $true)]$Unbound
)
$ErrorActionPreference = 'Stop'
try {
  if ($Unbound) { throw "as-user.ps1: no parameter took these arguments: $($Unbound -join ' ')" }
  if (-not $Out) { throw 'as-user.ps1: no -Out given' }
  if (-not $Exe) { throw 'as-user.ps1: no -Exe given' }
  if ($EnvB64) {
    $carried = ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($EnvB64)))
    foreach ($prop in $carried.PSObject.Properties) { [Environment]::SetEnvironmentVariable($prop.Name, [string]$prop.Value, 'Process') }
  }
  $env:USERPROFILE = [Environment]::GetFolderPath('UserProfile')
  $env:LOCALAPPDATA = [Environment]::GetFolderPath('LocalApplicationData')
  $env:APPDATA = [Environment]::GetFolderPath('ApplicationData')
  $env:TEMP = Join-Path $env:LOCALAPPDATA 'Temp'
  $env:TMP = $env:TEMP
  New-Item -ItemType Directory -Force -Path $env:TEMP | Out-Null
  # the program's command line, built whole by the caller (as-user-run.mjs, winArg) and used as it is
  $line = ''
  if ($LineB64) { $line = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($LineB64)) }
  $o = "$Out.stdout"
  $e = "$Out.stderr"
  $start = @{ FilePath = $Exe; NoNewWindow = $true; PassThru = $true; RedirectStandardOutput = $o; RedirectStandardError = $e }
  if ($line) { $start.ArgumentList = $line }
  if ($Cwd) { $start.WorkingDirectory = $Cwd }
  try { $p = Start-Process @start } catch { throw "as-user.ps1: $Exe could not be started: $($_.Exception.Message)" }
  $null = $p.Handle  # keeps the exit code readable after the process ends
  $p.WaitForExit()
  $text = ''
  foreach ($f in @($o, $e)) {
    # a child still running may hold the file open for writing: read it shared
    $fs = [IO.File]::Open($f, 'Open', 'Read', 'ReadWrite')
    try { $text += (New-Object IO.StreamReader($fs)).ReadToEnd() } finally { $fs.Dispose() }
  }
  Set-Content -Path $Out -Value $text -Encoding UTF8
  exit $p.ExitCode
} catch {
  $msg = "$($_.Exception.Message)"
  if ($msg -notmatch '^as-user\.ps1: ') { $msg = "as-user.ps1: $msg" }
  if ($Out) { try { Set-Content -Path $Out -Value $msg -Encoding UTF8 } catch { } }
  [Console]::Error.WriteLine($msg)
  exit 2
}
