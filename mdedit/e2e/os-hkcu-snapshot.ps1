# A snapshot of the per-user shell state the milestone 9 tests could change (BRIEF §4), for a
# before / after comparison: exports of the HKCU keys (classes, registered applications, Explorer's
# per-extension lists and recent documents, new-handler notices, Windows' display-name cache
# (MuiCache) and the Program Compatibility Assistant's store) and the Recent and jump-list folders
# (names, sizes, times, hashes). -Light: only the two caches and the tests' own key (every run).
# Written to -Out, which must be the test's own folder; read only.
param([Parameter(Mandatory)] [string] $Out, [switch] $Light)
$ErrorActionPreference = "Continue"
New-Item -ItemType Directory -Force $Out | Out-Null
$keys = @{
  muicache = "HKCU\Software\Classes\Local Settings\Software\Microsoft\Windows\Shell\MuiCache";
  pca = "HKCU\Software\Microsoft\Windows NT\CurrentVersion\AppCompatFlags\Compatibility Assistant\Store";
  mdedittest = "HKCU\Software\MDEditTest";
}
if (-not $Light) {
  $recent = Join-Path $env:APPDATA "Microsoft\Windows\Recent"
  Get-ChildItem -Force $recent -File | ForEach-Object { "{0}`t{1}`t{2}" -f $_.Name, $_.Length, $_.LastWriteTimeUtc.Ticks } | Set-Content -Encoding UTF8 (Join-Path $Out "recent.txt")
  foreach ($d in "AutomaticDestinations", "CustomDestinations") {
    Get-ChildItem -Force (Join-Path $recent $d) -File | ForEach-Object { "{0}`t{1}`t{2}`t{3}" -f $_.Name, $_.Length, $_.LastWriteTimeUtc.Ticks, (Get-FileHash $_.FullName -Algorithm SHA256).Hash } | Set-Content -Encoding UTF8 (Join-Path $Out "$d.txt")
  }
  $keys.recentdocs = "HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\RecentDocs"
  $keys.toasts = "HKCU\Software\Microsoft\Windows\CurrentVersion\ApplicationAssociationToasts"
  $keys.fileexts = "HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts"
  $keys.regapps = "HKCU\Software\RegisteredApplications"
  $keys.classes = "HKCU\Software\Classes"
}
foreach ($k in $keys.Keys) { & reg.exe export $keys[$k] (Join-Path $Out "$k.reg") /y 2>&1 | Out-Null }
Write-Output "done"
