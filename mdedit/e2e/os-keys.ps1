# Sends real OS key presses to the MDEdit window whose title contains -Title, only while that window
# is the foreground window (BRIEF §4: input goes to our window or nowhere). Used by the end-to-end
# test of review F1: WebDriver's key actions do not trigger WebView2's browser accelerator keys.
param([Parameter(Mandatory)] [string] $Title, [Parameter(Mandatory)] [string] $Keys)
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Fg {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
}
"@
Add-Type -AssemblyName System.Windows.Forms
$p = Get-Process mdedit -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like "*$Title*" } | Select-Object -First 1
if (-not $p) { Write-Output "no-window"; exit 2 }
$h = $p.MainWindowHandle
[Fg]::ShowWindow($h, 9) | Out-Null
for ($i = 0; $i -lt 20 -and [Fg]::GetForegroundWindow() -ne $h; $i++) { [Fg]::SetForegroundWindow($h) | Out-Null; Start-Sleep -Milliseconds 100 }
if ([Fg]::GetForegroundWindow() -ne $h) { Write-Output "not-foreground"; exit 3 }
foreach ($k in $Keys.Split(",")) {
  if ([Fg]::GetForegroundWindow() -ne $h) { Write-Output "lost-foreground"; exit 3 }
  [System.Windows.Forms.SendKeys]::SendWait($k)
  Start-Sleep -Milliseconds 300
}
Write-Output "sent"
