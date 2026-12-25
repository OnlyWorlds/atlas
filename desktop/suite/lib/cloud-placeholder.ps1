# SHOULD-5's measurement (the owner's ruling 3): a folder with a cloud-file reparse tag, made with no
# administrator and no sign-in. The Cloud Files API registers a sync root on a folder of the suite's own
# (CfRegisterSyncRoot), and converts a folder, a folder in it and a file in that to placeholders
# (CfConvertToPlaceholder): each then carries IO_REPARSE_TAG_CLOUD_6 (0x9000601A), as OneDrive's do.
# -Action make | mark | unregister (the suite always unregisters after). `mark`: a folder that is there
# already, registered, and every file and folder in it converted as it stands. -Quiet: how many were, and each
# that was not, in place of a line for each.
param([string]$Root, [string]$Action = 'make', [switch]$Quiet)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class Cf {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct REG { public uint StructSize; public string ProviderName; public string ProviderVersion; public IntPtr SyncRootIdentity; public uint SyncRootIdentityLength; public IntPtr FileIdentity; public uint FileIdentityLength; public Guid ProviderId; }
  [StructLayout(LayoutKind.Sequential)]
  public struct POL { public uint StructSize; public ushort HydPrimary; public ushort HydModifier; public ushort PopPrimary; public ushort PopModifier; public uint InSync; public uint HardLink; public uint PlaceholderManagement; }
  [DllImport("cldapi.dll", CharSet = CharSet.Unicode)] public static extern int CfRegisterSyncRoot(string path, ref REG reg, ref POL pol, uint flags);
  [DllImport("cldapi.dll", CharSet = CharSet.Unicode)] public static extern int CfUnregisterSyncRoot(string path);
  [DllImport("cldapi.dll")] public static extern int CfConvertToPlaceholder(IntPtr h, byte[] id, uint idLen, uint flags, IntPtr usn, IntPtr ov);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern IntPtr CreateFileW(string n, uint a, uint s, IntPtr sa, uint d, uint f, IntPtr t);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
}
'@
if ($Action -eq 'unregister') { "unregister: 0x{0:X8}" -f [Cf]::CfUnregisterSyncRoot($Root); exit 0 }
$id = [Runtime.InteropServices.Marshal]::StringToHGlobalUni('ow-trial-sh5')
$reg = New-Object Cf+REG; $reg.StructSize = [Runtime.InteropServices.Marshal]::SizeOf($reg); $reg.ProviderName = 'OwTrialSh5'; $reg.ProviderVersion = '1.0'
$reg.SyncRootIdentity = $id; $reg.SyncRootIdentityLength = 24; $reg.ProviderId = [Guid]'0f1e2d3c-4b5a-4968-8778-a1b2c3d4e5f6'
$pol = New-Object Cf+POL; $pol.StructSize = [Runtime.InteropServices.Marshal]::SizeOf($pol); $pol.HydPrimary = 2; $pol.PopPrimary = 3
"register: 0x{0:X8}" -f [Cf]::CfRegisterSyncRoot($Root, [ref]$reg, [ref]$pol, 0)
if ($Action -eq 'mark') {
  $marked = 0
  foreach ($i in Get-ChildItem -Recurse -Force $Root | Sort-Object { $_.FullName.Length } -Descending) {
    $h = [Cf]::CreateFileW($i.FullName, [uint32]3221225472, 7, [IntPtr]::Zero, 3, 0x02000000, [IntPtr]::Zero)
    if ($h -eq [IntPtr](-1)) { "open $($i.Name) failed: " + [Runtime.InteropServices.Marshal]::GetLastWin32Error(); continue }
    $fid = [Text.Encoding]::UTF8.GetBytes($i.Name)
    $r = [Cf]::CfConvertToPlaceholder($h, $fid, $fid.Length, 1, [IntPtr]::Zero, [IntPtr]::Zero)
    [void][Cf]::CloseHandle($h)
    if ($Quiet) { if ($r -eq 0) { $marked++ } else { "{0}: 0x{1:X8}" -f $i.Name, $r }; continue }
    # the attributes as this program is shown them
    "{0}: 0x{1:X8} attributes=0x{3:X} tag={2}" -f $i.Name, $r, ((fsutil reparsepoint query $i.FullName 2>&1 | Select-String 'Reparse Tag Value') -join ''), [int](Get-Item -Force $i.FullName).Attributes
  }
  if ($Quiet) { "marked: $marked" }
  exit 0
}
foreach ($rel in @('Home Of Worlds', 'Home Of Worlds\full', 'Home Of Worlds\full\one.json')) {
  $p = Join-Path $Root $rel
  if ($rel.EndsWith('.json')) { Set-Content -Path $p -Value '{}' -NoNewline } else { New-Item -ItemType Directory -Force $p | Out-Null }
}
foreach ($rel in @('Home Of Worlds\full\one.json', 'Home Of Worlds\full', 'Home Of Worlds')) {
  $p = Join-Path $Root $rel
  $h = [Cf]::CreateFileW($p, [uint32]3221225472, 7, [IntPtr]::Zero, 3, 0x02000000, [IntPtr]::Zero)
  if ($h -eq [IntPtr](-1)) { "open $rel failed: " + [Runtime.InteropServices.Marshal]::GetLastWin32Error(); continue }
  $fid = [Text.Encoding]::UTF8.GetBytes($rel)
  "convert ${rel}: 0x{0:X8}" -f [Cf]::CfConvertToPlaceholder($h, $fid, $fid.Length, 1, [IntPtr]::Zero, [IntPtr]::Zero)
  [void][Cf]::CloseHandle($h)
}
foreach ($rel in @('Home Of Worlds', 'Home Of Worlds\full', 'Home Of Worlds\full\one.json')) {
  $i = Get-Item -Force (Join-Path $Root $rel)
  "{0}: attrs={1} tag={2}" -f $rel, $i.Attributes, ((fsutil reparsepoint query (Join-Path $Root $rel) 2>&1 | Select-String 'Reparse Tag Value') -join '')
}
