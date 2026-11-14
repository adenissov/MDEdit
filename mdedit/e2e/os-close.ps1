# Asks an MDEdit window to close the way its close button does: WM_CLOSE posted to the top-level
# window whose title contains -Title (in the process -ProcessId, if given). No input is sent and no
# window is brought to the front. Prints "posted" or "no-window".
param([Parameter(Mandatory)] [string] $Title, [int] $ProcessId = 0)
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Wm {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  public static bool Close(string title, uint pid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (pid != 0 && p != pid) return true;
      if (!IsWindowVisible(h)) return true;
      var sb = new System.Text.StringBuilder(512); GetWindowText(h, sb, 512);
      var t = sb.ToString();
      if (t.EndsWith(" - MDEdit") && t.Contains(title)) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    if (found == IntPtr.Zero) return false;
    return PostMessage(found, 0x0010, IntPtr.Zero, IntPtr.Zero);
  }
}
"@
if ([Wm]::Close($Title, [uint32]$ProcessId)) { Write-Output "posted" } else { Write-Output "no-window"; exit 2 }
