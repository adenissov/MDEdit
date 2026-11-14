# Brings the MDEdit window whose title contains -Title to the front (so that WebView2's native context
# menu, which the tests open, is visible and gets the keys os-keys.ps1 sends). Sends no input.
# Prints "front" or "not-foreground".
param([Parameter(Mandatory)] [string] $Title)
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Fr {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
}
"@
$p = Get-Process mdedit -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like "*$Title*" } | Select-Object -First 1
if (-not $p) { Write-Output "no-window"; exit 2 }
$h = $p.MainWindowHandle
[Fr]::ShowWindow($h, 9) | Out-Null
for ($i = 0; $i -lt 20 -and [Fr]::GetForegroundWindow() -ne $h; $i++) { [Fr]::SetForegroundWindow($h) | Out-Null; Start-Sleep -Milliseconds 100 }
if ([Fr]::GetForegroundWindow() -ne $h) { Write-Output "not-foreground"; exit 3 }
Write-Output "front"
