# Cold start (NF-1, review F13): process creation -> the document window is shown. The window is
# created hidden and shown by `window_ready`, after the page has rendered the document, so the moment
# the process gets a visible main window is "an editable window". Runs the e2e build (feature `e2e`)
# with its own WebView2 and data folders, so nothing of the user's is touched; the first run uses a
# fresh WebView2 folder (first launch ever), the others reuse it (warm).
#   powershell -File e2e/coldstart.ps1 -Exe target/e2e/release/mdedit.exe -File corpus/c5/docs/x.md -Runs 6
param([Parameter(Mandatory)] [string] $Exe, [string] $File = "", [int] $Runs = 6)
$ErrorActionPreference = "Stop"
$data = Join-Path $env:TEMP ("mdedit-coldstart-" + [guid]::NewGuid())
New-Item -ItemType Directory $data | Out-Null
$env:MDEDIT_WEBVIEW_DATA = Join-Path $data "wv2"
$env:MDEDIT_LOCAL_DATA = Join-Path $data "local"
$env:MDEDIT_SETTINGS_DIR = Join-Path $data "settings"
$env:MDEDIT_INSTANCE = "coldstart-" + [guid]::NewGuid()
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
$times = @()
try {
  for ($i = 1; $i -le $Runs; $i++) {
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $p = if ($File) { Start-Process -FilePath $Exe -ArgumentList ('"' + $File + '"') -PassThru } else { Start-Process -FilePath $Exe -PassThru }
    while ($sw.ElapsedMilliseconds -lt 20000) {
      if ([Win]::Shown([uint32]$p.Id)) { break }
      Start-Sleep -Milliseconds 2
    }
    $ms = $sw.ElapsedMilliseconds
    $times += $ms
    # The app's own marks (ms since process creation), when this build writes them.
    $marks = ""
    if (Test-Path $timing) {
      $marks = (Get-Content $timing | ForEach-Object { $p = $_.Split(" "); "$($p[1]) $($p[0])" }) -join ", "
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
  Get-Process msedgewebview2 -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.CommandLine -like "*$data*" } | Stop-Process -Force -ErrorAction SilentlyContinue
  for ($k = 0; $k -lt 20 -and (Test-Path $data); $k++) { Start-Sleep -Milliseconds 250; Remove-Item -Recurse -Force $data -ErrorAction SilentlyContinue }
}
