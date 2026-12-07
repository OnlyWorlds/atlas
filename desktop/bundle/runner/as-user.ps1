# Runs one program as the standard user the job made (the bundle job, section 6), with that user's own
# environment: Start-Process hands the child the caller's, so USERPROFILE, LOCALAPPDATA, APPDATA, TEMP
# and TMP are set here from the user's own known folders; GITHUB_ACTIONS, RUNNER_ENVIRONMENT and
# RUNNER_TEMP come over from the caller. Started by bundle/runner/users.mjs through
# Start-Process -Credential -LoadUserProfile; exits with the program's exit code. Its standard output
# and error go to -Out.
param(
  [Parameter(Mandatory = $true)][string]$Exe,
  [string]$ArgsJson = '[]',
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
$argv = @(ConvertFrom-Json $ArgsJson)
$quoted = ($argv | ForEach-Object { if ($_ -match '[\s"]') { '"' + ($_ -replace '"', '\"') + '"' } else { $_ } }) -join ' '
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $Exe
$psi.Arguments = $quoted
$psi.UseShellExecute = $false
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
if ($Cwd) { $psi.WorkingDirectory = $Cwd }
$p = [System.Diagnostics.Process]::Start($psi)
$o = $p.StandardOutput.ReadToEndAsync()
$e = $p.StandardError.ReadToEndAsync()
$p.WaitForExit()
Set-Content -Path $Out -Value ($o.Result + $e.Result) -Encoding UTF8
exit $p.ExitCode
