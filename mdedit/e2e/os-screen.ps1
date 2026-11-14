# Saves a picture of the screen area of the MDEdit window whose title contains -Title (and of what is
# drawn over it, such as WebView2's context menu) to -Out (PNG). Only the window's visible frame inside
# the work area is taken (no taskbar, nothing beside the window). Reads pixels only; sends no input.
param([Parameter(Mandatory)] [string] $Title, [Parameter(Mandatory)] [string] $Out)
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Scr {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int size);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
"@
[Scr]::SetProcessDPIAware() | Out-Null
$p = Get-Process mdedit -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like "*$Title*" } | Select-Object -First 1
if (-not $p) { Write-Output "no-window"; exit 2 }
$r = New-Object Scr+RECT
[Scr]::DwmGetWindowAttribute($p.MainWindowHandle, 9, [ref]$r, 16) | Out-Null
$wa = [System.Windows.Forms.Screen]::FromHandle($p.MainWindowHandle).WorkingArea
$l = [Math]::Max($r.L, $wa.Left); $t = [Math]::Max($r.T, $wa.Top); $ri = [Math]::Min($r.R, $wa.Right); $b = [Math]::Min($r.B, $wa.Bottom)
$w = $ri - $l; $h = $b - $t
if ($w -le 0 -or $h -le 0) { Write-Output "off-screen"; exit 3 }
$bmp = New-Object System.Drawing.Bitmap $w, $h
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($l, $t, 0, 0, (New-Object System.Drawing.Size $w, $h))
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
Write-Output "saved"
