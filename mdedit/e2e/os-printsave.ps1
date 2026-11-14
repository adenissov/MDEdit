# Answers the "Save Print Output As" dialog of the "Microsoft Print to PDF" printer for a print the
# end-to-end tests started (milestone 8): finds the dialog (window class #32770 with that title) in a
# process of the application's tree (-RootId: the tauri-driver or the app), writes -Out into its file
# name box (WM_SETTEXT) and presses Save (WM_COMMAND IDOK). No input is sent, no window is brought to
# the front, and nothing else is touched. Prints {"saved": true, "title": …} or {"none": true}.
param([Parameter(Mandatory)] [int] $RootId, [Parameter(Mandatory)] [string] $Out, [int] $WaitMs = 30000, [string] $Shot = "")
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class PrintSave {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr w, string l);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  public static IntPtr Find(HashSet<uint> pids, string title) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (!pids.Contains(p) || !IsWindowVisible(h)) return true;
      var c = new StringBuilder(64); GetClassName(h, c, 64);
      var t = new StringBuilder(256); GetWindowText(h, t, 256);
      if (c.ToString() == "#32770" && t.ToString() == title) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  // The file name box: the Edit inside the combo box with control id 1148 (cmb13), or the first Edit.
  public static IntPtr NameBox(IntPtr dlg) {
    IntPtr first = IntPtr.Zero, named = IntPtr.Zero;
    EnumChildWindows(dlg, (h, l) => {
      var c = new StringBuilder(64); GetClassName(h, c, 64);
      if (c.ToString() == "Edit") {
        if (first == IntPtr.Zero) first = h;
      }
      if (GetDlgCtrlID(h) == 1148) {
        EnumChildWindows(h, (e, m) => { var cc = new StringBuilder(64); GetClassName(e, cc, 64); if (cc.ToString() == "Edit" && named == IntPtr.Zero) named = e; return true; }, IntPtr.Zero);
      }
      return true;
    }, IntPtr.Zero);
    return named != IntPtr.Zero ? named : first;
  }
}
"@
function Tree([int] $root) {
  $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId
  $set = New-Object 'System.Collections.Generic.HashSet[uint32]'
  [void]$set.Add([uint32]$root)
  $grew = $true
  while ($grew) {
    $grew = $false
    foreach ($p in $all) { if ($set.Contains([uint32]$p.ParentProcessId) -and $set.Add([uint32]$p.ProcessId)) { $grew = $true } }
  }
  return $set
}
$title = "Save Print Output As"
$h = [IntPtr]::Zero
$deadline = (Get-Date).AddMilliseconds($WaitMs)
while ($h -eq [IntPtr]::Zero -and (Get-Date) -lt $deadline) {
  $h = [PrintSave]::Find((Tree $RootId), $title)
  if ($h -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 250 }
}
if ($h -eq [IntPtr]::Zero) { Write-Output '{"none":true}'; exit 0 }
Start-Sleep -Milliseconds 500
if ($Shot) {
  $r = New-Object PrintSave+RECT
  [PrintSave]::GetWindowRect($h, [ref]$r) | Out-Null
  $bmp = New-Object System.Drawing.Bitmap ($r.R - $r.L), ($r.B - $r.T)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $dc = $g.GetHdc()
  [PrintSave]::PrintWindow($h, $dc, 2) | Out-Null
  $g.ReleaseHdc($dc)
  $bmp.Save($Shot, [System.Drawing.Imaging.ImageFormat]::Png)
}
$box = [PrintSave]::NameBox($h)
if ($box -eq [IntPtr]::Zero) { Write-Output '{"error":"no file name box"}'; exit 1 }
[PrintSave]::SendMessage($box, 0x000C, [IntPtr]::Zero, $Out) | Out-Null
Start-Sleep -Milliseconds 200
[PrintSave]::PostMessage($h, 0x0111, [IntPtr]1, [IntPtr]::Zero) | Out-Null
Write-Output (@{ saved = $true; title = $title } | ConvertTo-Json -Compress)
