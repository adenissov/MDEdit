# Reports the Windows app theme (AppsUseLightTheme) and whether the title bar of the MDEdit window
# whose title contains -Title is drawn dark (DWMWA_USE_IMMERSIVE_DARK_MODE). Reads only.
# Prints one JSON line: {"windowsDark": bool, "titleBarDark": bool | null}.
param([Parameter(Mandatory)] [string] $Title)
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Dwm {
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int value, int size);
}
"@
$light = (Get-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize" -Name AppsUseLightTheme -ErrorAction SilentlyContinue).AppsUseLightTheme
$p = Get-Process mdedit -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like "*$Title*" } | Select-Object -First 1
$dark = $null
if ($p) { $v = 0; if ([Dwm]::DwmGetWindowAttribute($p.MainWindowHandle, 20, [ref]$v, 4) -eq 0) { $dark = ($v -ne 0) } }
$o = @{ windowsDark = ($light -eq 0); titleBarDark = $dark }
Write-Output ($o | ConvertTo-Json -Compress)
