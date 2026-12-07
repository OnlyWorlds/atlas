# Runs one program as the standard user the job made (the bundle job, section 6), with that user's own
# environment: Start-Process hands the child the caller's, so USERPROFILE, LOCALAPPDATA, APPDATA, TEMP
# and TMP are set here from the user's own known folders; GITHUB_ACTIONS, RUNNER_ENVIRONMENT and
# RUNNER_TEMP come over from the caller. Started by bundle/runner/users.mjs through
# Start-Process -Credential -LoadUserProfile; exits with the program's exit code. Its standard output
# and error go to -Out.
#
# The arguments come as base64 of a JSON list: a JSON list inside -ArgumentList's one command line
# lost its double quotes to Windows' parser (the runner's sixth run: node was handed
# "[...run.mjs,rows]" as one path). The output goes to files, never pipes read to their end: a program
# that leaves a child running (the service's `launch`) hands it the pipes, and a read to the end then
# waits for that child.
param(
  [Parameter(Mandatory = $true)][string]$Exe,
  [string]$ArgsB64 = '',
  [string]$Cwd = '',
  [Parameter(Mandatory = $true)][string]$Out
)
$ErrorActionPreference = 'Stop'
$env:USERPROFILE = [Environment]::GetFolderPath('UserProfile')
$env:LOCALAPPDATA = [Environment]::GetFolderPath('LocalApplicationData')
$env:APPDATA = [Environment]::GetFolderPath('ApplicationData')
$env:TEMP = Join-Path $env:LOCALAPPDATA 'Temp'
$env:TMP = $env:TEMP
New-Item -ItemType Directory -Force -Path $env:TEMP | Out-Null
$argv = @()
if ($ArgsB64) {
  $json = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($ArgsB64))
  # Windows PowerShell writes a JSON list as one object: each item is taken from it by hand.
  foreach ($a in (ConvertFrom-Json $json)) { $argv += [string]$a }
}
# one command line for CreateProcess: an argument with a space, a tab or a quote in quotes, its quotes escaped
$quoted = ($argv | ForEach-Object { if ($_ -eq '' -or $_ -match '[\s"]') { '"' + ($_ -replace '"', '\"') + '"' } else { $_ } }) -join ' '
$o = "$Out.stdout"
$e = "$Out.stderr"
$start = @{ FilePath = $Exe; NoNewWindow = $true; PassThru = $true; RedirectStandardOutput = $o; RedirectStandardError = $e }
if ($quoted) { $start.ArgumentList = $quoted }
if ($Cwd) { $start.WorkingDirectory = $Cwd }
$p = Start-Process @start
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
