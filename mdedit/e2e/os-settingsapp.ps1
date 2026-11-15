# Windows Settings, for the one Default Apps check (W-1; MDEDIT_E2E_DEFAULT_APPS=1):
#   -Action state           {"running": SystemSettings.exe runs, "window": a "Settings" window is shown}
#   -Action shot -Out <png> a picture of the Settings window's own rectangle (nothing beside it)
#   -Action close           WM_CLOSE to the Settings window (its close button's message)
# The test uses it only when Settings was not open before, so it never closes the user's Settings.
# Sends no input; changes nothing in Settings.
param([Parameter(Mandatory)] [string] $Action, [string] $Out = "")
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class Sw {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int size);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public static IntPtr Find() {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var c = new StringBuilder(64); GetClassName(h, c, 64);
      var t = new StringBuilder(256); GetWindowText(h, t, 256);
      if (c.ToString() == "ApplicationFrameWindow" && t.ToString() == "Settings") { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@
[Sw]::SetProcessDPIAware() | Out-Null
$h = [Sw]::Find()
switch ($Action) {
  "state" { Write-Output (@{ running = [bool](Get-Process SystemSettings -ErrorAction SilentlyContinue); window = ($h -ne [IntPtr]::Zero) } | ConvertTo-Json -Compress) }
  "shot" {
    if ($h -eq [IntPtr]::Zero) { Write-Output '{"none":true}'; exit 2 }
    $r = New-Object Sw+RECT
    [Sw]::DwmGetWindowAttribute($h, 9, [ref]$r, 16) | Out-Null
    # Only the page itself: not the navigation pane, which shows the Windows account's name, e-mail
    # address and picture.
    $w = $r.R - $r.L; $hh = $r.B - $r.T
    $x = $r.L + [int]($w * 0.30); $y = $r.T + [int]($hh * 0.06); $cw = $r.R - $x; $ch = [int]($hh * 0.40)
    $bmp = New-Object System.Drawing.Bitmap $cw, $ch
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($x, $y, 0, 0, (New-Object System.Drawing.Size $cw, $ch))
    $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
    Write-Output '{"saved":true}'
  }
  "close" {
    if ($h -eq [IntPtr]::Zero) { Write-Output '{"none":true}'; exit 0 }
    [Sw]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
    Write-Output '{"posted":true}'
  }
}
