# Cold start (NF-1, review F13): process creation -> the document window is shown. The window is
# created hidden and shown by `window_ready`, after the page has rendered the document, so the moment
# the process gets a visible main window is "an editable window". Runs the e2e build (feature `e2e`)
# with its own WebView2 and data folders, so nothing of the user's is touched; the first run uses a
# fresh WebView2 folder (first launch ever), the others reuse it (warm).
#   powershell -File e2e/coldstart.ps1 -Exe target/e2e/release/mdedit.exe -File corpus/c5/docs/x.md -Runs 6
# -Release (milestone 10): the shipped exe, which reads none of the e2e variables: it is copied into the
# run's folder (so its portable settings are written there) and started with LOCALAPPDATA pointing
# into that folder (recovery and WebView2 folders), so nothing of the user's MDEdit is used. The process
# is created directly (not through the shell), so Windows records nothing about it (MuiCache, PCA).
param([Parameter(Mandatory)] [string] $Exe, [string] $File = "", [int] $Runs = 6, [switch] $Release, [string] $AppArgs = "")
$ErrorActionPreference = "Stop"
$Exe = (Resolve-Path $Exe).Path
if ($File) { $File = (Resolve-Path $File).Path }
$data = Join-Path $env:TEMP ("mdedit-coldstart-" + [guid]::NewGuid())
New-Item -ItemType Directory $data | Out-Null
$env:MDEDIT_WEBVIEW_DATA = Join-Path $data "wv2"
$env:MDEDIT_LOCAL_DATA = Join-Path $data "local"
$env:MDEDIT_SETTINGS_DIR = Join-Path $data "settings"
$env:MDEDIT_INSTANCE = "coldstart-" + [guid]::NewGuid()
if ($Release) {
  if (Get-Process mdedit -ErrorAction SilentlyContinue | Where-Object { $_.Path -notlike "*mdedit-coldstart-*" -and $_.Path -notlike "*\target\e2e\*" }) { throw "an MDEdit is running: the shipped exe would hand its file to it" }
  $copy = Join-Path $data "exe"
  New-Item -ItemType Directory $copy | Out-Null
  Copy-Item $Exe (Join-Path $copy "mdedit.exe")
  $Exe = Join-Path $copy "mdedit.exe"
  $env:LOCALAPPDATA = Join-Path $data "localappdata"
}
$timing = Join-Path $data "timing.txt"
$env:MDEDIT_E2E_TIMING = $timing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Win {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
  /// A visible top-level window of process pid whose title ends with "MDEdit".
  public static bool Shown(uint pid) {
    bool found = false;
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p != pid || !IsWindowVisible(h)) return true;
      var sb = new System.Text.StringBuilder(512); GetWindowText(h, sb, 512);
      if (sb.ToString().EndsWith("MDEdit")) { found = true; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@
function Remove-RunCache {
  $mui = "HKCU:\Software\Classes\Local Settings\Software\Microsoft\Windows\Shell\MuiCache"
  $prefix = (Join-Path $env:TEMP "mdedit-coldstart-")
  (Get-Item $mui).Property | Where-Object { $_.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) } | ForEach-Object {
    $run = $_.Substring(0, $_.IndexOf("\", $prefix.Length))
    if ($run -eq $data -or -not (Test-Path -LiteralPath $run)) { Remove-ItemProperty -Path $mui -Name $_ -ErrorAction SilentlyContinue }
  }
}
if ($Release) { Remove-RunCache }
$times = @()
try {
  for ($i = 1; $i -le $Runs; $i++) {
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $si = New-Object Diagnostics.ProcessStartInfo $Exe
    $si.UseShellExecute = $false
    $si.Arguments = $AppArgs
    if ($File) { $si.Arguments = ($AppArgs + ' "' + (Resolve-Path $File).Path + '"').Trim() }
    $p = [Diagnostics.Process]::Start($si)
    while ($sw.ElapsedMilliseconds -lt 20000) {
      if ([Win]::Shown([uint32]$p.Id)) { break }
      Start-Sleep -Milliseconds 2
    }
    $ms = $sw.ElapsedMilliseconds
    $times += $ms
    # The app's own marks (ms since process creation), when this build writes them.
    $marks = ""
    if (Test-Path $timing) {
      $marks = (Get-Content $timing | ForEach-Object { $q = $_.Split(" "); "$($q[1]) $($q[0])" }) -join ", "
      Remove-Item $timing -ErrorAction SilentlyContinue
    }
    Write-Output ("run {0}: {1} ms{2}  [{3}]" -f $i, $ms, $(if ($i -eq 1) { " (fresh WebView2 folder)" } else { "" }), $marks)
    Start-Sleep -Milliseconds 300
    Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
    $p.WaitForExit(5000) | Out-Null
    Start-Sleep -Milliseconds 700
  }
  $warm = $times | Select-Object -Skip 1 | Sort-Object
  if ($warm.Count -gt 0) { Write-Output ("warm: min {0} ms, median {1} ms, max {2} ms" -f $warm[0], $warm[[int][math]::Floor(($warm.Count - 1) / 2)], $warm[-1]) }
} finally {
  # This run's WebView2 processes only (their command line names its own data folder). Windows
  # PowerShell 5.1 has no CommandLine on Get-Process: read it from Win32_Process (review F3).
  Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($data, [StringComparison]::OrdinalIgnoreCase) -ge 0 } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  for ($k = 0; $k -lt 20 -and (Test-Path $data); $k++) { Start-Sleep -Milliseconds 250; Remove-Item -Recurse -Force $data -ErrorAction SilentlyContinue }
  # Windows caches the display name of every exe that shows a window (MuiCache), even one started
  # without the shell, and writes it late (once more than 9 s after the run): this run's values and
  # those of earlier runs whose folder is gone are removed, only names under %TEMP%\mdedit-coldstart-*
  # (milestone 10; review F3; BRIEF §4).
  if ($Release) {
    for ($k = 0; $k -lt 6; $k++) { Start-Sleep -Seconds 4; Remove-RunCache }
  }
}
