# Finds the native dialog (window class #32770) that a process shows, lists its title and the texts of
# its child windows, optionally saves a picture of it (PrintWindow), and optionally answers it by
# posting the button's command (cancel = IDCANCEL, yes = IDYES, no = IDNO). No input is sent and no
# window is brought to the front. Prints one JSON line: {"title", "texts": [...]} or {"none": true}.
param([Parameter(Mandatory)] [int] $ProcessId, [string] $Action = "list", [string] $Out = "")
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class Dlg {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  public static IntPtr Find(uint pid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p != pid || !IsWindowVisible(h)) return true;
      var c = new StringBuilder(64); GetClassName(h, c, 64);
      if (c.ToString() == "#32770") { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static string Title(IntPtr h) { var s = new StringBuilder(512); GetWindowText(h, s, 512); return s.ToString(); }
  public static List<string> Texts(IntPtr h) {
    var list = new List<string>();
    EnumChildWindows(h, (c, l) => { var s = new StringBuilder(512); GetWindowText(c, s, 512); if (s.Length > 0) list.Add(s.ToString()); return true; }, IntPtr.Zero);
    return list;
  }
}
"@
$h = [IntPtr]::Zero
for ($i = 0; $i -lt 50 -and $h -eq [IntPtr]::Zero; $i++) { $h = [Dlg]::Find([uint32]$ProcessId); if ($h -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 100 } }
if ($h -eq [IntPtr]::Zero) { Write-Output '{"none":true}'; exit 0 }
Start-Sleep -Milliseconds 400
$info = @{ title = [Dlg]::Title($h); texts = @([Dlg]::Texts($h)) } | ConvertTo-Json -Compress
if ($Out) {
  $r = New-Object Dlg+RECT
  [Dlg]::GetWindowRect($h, [ref]$r) | Out-Null
  $bmp = New-Object System.Drawing.Bitmap ($r.R - $r.L), ($r.B - $r.T)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $dc = $g.GetHdc()
  [Dlg]::PrintWindow($h, $dc, 2) | Out-Null
  $g.ReleaseHdc($dc)
  $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
}
$cmd = @{ cancel = 2; yes = 6; no = 7 }[$Action]
if ($cmd) { [Dlg]::PostMessage($h, 0x0111, [IntPtr]$cmd, [IntPtr]::Zero) | Out-Null }
Write-Output $info
