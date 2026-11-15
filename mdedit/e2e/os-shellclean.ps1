# Removes everything the milestone 9 tests can leave in the user's shell state, and nothing else
# (BRIEF §4). Safe to run at any time, also after a failed or killed run:
#   powershell -File e2e/os-shellclean.ps1 [-Work <run folder mdedit-e2e9-...>] [-AllRuns]
# It deletes only keys and values named after the tests (MDEditTest.Document, .mdetest, .mdetest2,
# mdedit-e2etest.exe, MDEditTest, AppUserModelID MDEdit.Test) and, with -Work, Windows' caches of
# executables inside that folder. Prints what it removed as JSON.
param([string] $Work = "", [switch] $AllRuns)
$ErrorActionPreference = "Continue"
$removed = New-Object System.Collections.Generic.List[string]
function Drop-Key([string] $k) {
  if (Test-Path -LiteralPath "Registry::HKEY_CURRENT_USER\$k") { Remove-Item -LiteralPath "Registry::HKEY_CURRENT_USER\$k" -Recurse -Force; $removed.Add("key HKCU\$k") }
}
function Drop-Values([string] $k, [scriptblock] $match) {
  $p = "Registry::HKEY_CURRENT_USER\$k"
  if (-not (Test-Path -LiteralPath $p)) { return }
  foreach ($name in (Get-Item -LiteralPath $p).Property) {
    if (& $match $name) { Remove-ItemProperty -LiteralPath $p -Name $name -Force; $removed.Add("value HKCU\$k\$name") }
  }
}
$ext = @(".mdetest", ".mdetest2")
Drop-Key "Software\Classes\MDEditTest.Document"
Drop-Key "Software\Classes\Applications\mdedit-e2etest.exe"
foreach ($e in $ext) {
  Drop-Key "Software\Classes\$e"
  Drop-Key "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\$e"
  Drop-Key "Software\Microsoft\Windows\CurrentVersion\Explorer\RecentDocs\$e"
}
Drop-Key "Software\MDEditTest"
Drop-Values "Software\RegisteredApplications" { param($n) $n -eq "MDEditTest" }
# "A new app can open this type" notices Windows records for a new handler.
Drop-Values "Software\Microsoft\Windows\CurrentVersion\ApplicationAssociationToasts" { param($n) $n -like "MDEditTest.Document*" -or $n -like "*_.mdetest" -or $n -like "*_.mdetest2" -or $n -like "Applications\mdedit-e2etest.exe*" }
# Windows' caches of the test executables: their display names (MuiCache) and the Program
# Compatibility Assistant's list of programs started (review F1). Only values naming an executable
# inside a run folder (`mdedit-e2e9-<random>`): with -Work that run's, with -AllRuns every run's.
$mui = "Software\Classes\Local Settings\Software\Microsoft\Windows\Shell\MuiCache"
$pca = "Software\Microsoft\Windows NT\CurrentVersion\AppCompatFlags\Compatibility Assistant\Store"
if ($Work) {
  $w = (Resolve-Path -LiteralPath $Work -ErrorAction SilentlyContinue).Path
  if (-not $w) { $w = $Work }
  $w = $w.TrimEnd("\")
  # Never a folder of the user's: only a run folder of the suite (review F5).
  if ((Split-Path -Leaf $w) -notlike "mdedit-e2e9-*") { Write-Output '{"error":"-Work must be a run folder (mdedit-e2e9-*)"}'; exit 2 }
  $prefix = $w + "\"
  foreach ($k in @($mui, $pca)) { Drop-Values $k { param($n) $n.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) } }
}
if ($AllRuns) {
  foreach ($k in @($mui, $pca)) { Drop-Values $k { param($n) $n -like "*\mdedit-e2e9-*" } }
}
Drop-Values $mui { param($n) $n -like "*\mdedit-e2etest.exe.*" }
# The test AppUserModelID's jump list (MDEdit.Test; its files are named by the ID's CRC-64).
$recent = Join-Path $env:APPDATA "Microsoft\Windows\Recent"
foreach ($f in @("AutomaticDestinations\c78fc428f29e618e.automaticDestinations-ms", "CustomDestinations\c78fc428f29e618e.customDestinations-ms")) {
  $p = Join-Path $recent $f
  if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force; $removed.Add("file $f") }
}
foreach ($l in Get-ChildItem -LiteralPath $recent -Filter "*.mdetest*.lnk" -File -ErrorAction SilentlyContinue) { Remove-Item -LiteralPath $l.FullName -Force; $removed.Add("file Recent\$($l.Name)") }
# Tell Explorer the associations changed, so nothing stale stays in its menus.
Add-Type -Namespace M9 -Name Shell -MemberDefinition '[DllImport("shell32.dll")] public static extern void SHChangeNotify(int e, uint f, IntPtr a, IntPtr b);'
[M9.Shell]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)
Write-Output (@{ removed = @($removed) } | ConvertTo-Json -Compress)
