# What Windows says about the MDEdit window whose title contains -Title (UI-6): its rectangle
# (GetWindowRect, physical pixels), whether it is maximized, its DPI and its DPI awareness
# (per-monitor v2 expected). Reads only; sends no input. Prints one JSON line, or {"none":true}.
param([Parameter(Mandatory)] [string] $Title)
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Wi {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetWindowDpiAwarenessContext(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetAwarenessFromDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] public static extern bool AreDpiAwarenessContextsEqual(IntPtr a, IntPtr b);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  public static IntPtr Find(string title) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var sb = new System.Text.StringBuilder(512); GetWindowText(h, sb, 512);
      var t = sb.ToString();
      if (t.EndsWith(" - MDEdit") && t.Contains(title)) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@
# This script reads physical pixels too.
[Wi]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null
Add-Type -AssemblyName System.Windows.Forms
$wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$primary = @{ x = $wa.X; y = $wa.Y; width = $wa.Width; height = $wa.Height }
$h = [Wi]::Find($Title)
if ($h -eq [IntPtr]::Zero) { Write-Output (@{ none = $true; primary = $primary } | ConvertTo-Json -Compress); exit 0 }
$r = New-Object Wi+RECT
[Wi]::GetWindowRect($h, [ref]$r) | Out-Null
$ctx = [Wi]::GetWindowDpiAwarenessContext($h)
@{
  x = $r.L; y = $r.T; width = $r.R - $r.L; height = $r.B - $r.T
  maximized = [Wi]::IsZoomed($h)
  dpi = [Wi]::GetDpiForWindow($h)
  awareness = [Wi]::GetAwarenessFromDpiAwarenessContext($ctx)
  perMonitorV2 = [Wi]::AreDpiAwarenessContextsEqual($ctx, [IntPtr](-4))
  primary = $primary
} | ConvertTo-Json -Compress
