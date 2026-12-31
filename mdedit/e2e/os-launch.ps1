# BUG-004: a double-click in Explorer on a file while MDEdit runs, as far as a test can make one. A
# small window of this script takes the foreground (Explorer has it at a double-click), starts
# <exe> "<file>" as its child (the second process: it hands the file to the running MDEdit and exits),
# then watches, without sending any input, until the window titled "<name> - MDEdit" is the visible
# foreground window and has stayed so for -HoldMs, or -WaitMs passes. Prints one JSON line: whether
# this window had the foreground, the exit code and time of the second process, when the new window
# appeared, was shown and came to the front (and whether it had the foreground while still hidden),
# and what is in front at the end ("new", "launcher", "other-mdedit" or "other"; never a title). When the new window lost the front again,
# `after` lists what followed: the time, the program and the kind of its window ("none": no window).
param([Parameter(Mandatory)] [string] $Exe, [Parameter(Mandatory)] [string] $File, [int] $WaitMs = 10000, [int] $HoldMs = 0)
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public static class La {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  public static string Who(IntPtr h) {
    if (h == IntPtr.Zero) return "none";
    uint pid; GetWindowThreadProcessId(h, out pid); var sb = new StringBuilder(256); GetClassName(h, sb, 256);
    string name = "?"; try { name = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch {}
    return name + "/" + sb;
  }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
  public static string Title(IntPtr h) { var sb = new StringBuilder(512); GetWindowText(h, sb, 512); return sb.ToString(); }
  public static IntPtr Find(string title) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => { if (Title(h) == title) { found = h; return false; } return true; }, IntPtr.Zero);
    return found;
  }
  // Whether a is above b in the Z order (both top-level).
  public static bool Above(IntPtr a, IntPtr b) {
    for (IntPtr h = GetWindow(a, 2); h != IntPtr.Zero; h = GetWindow(h, 2)) if (h == b) return true;
    return false;
  }
}
"@
$name = [System.IO.Path]::GetFileName($File)
$title = "$name - MDEdit"
$f = New-Object System.Windows.Forms.Form
$f.Text = "mdedit-e2e-launcher"; $f.StartPosition = "Manual"; $f.Left = 40; $f.Top = 40; $f.Width = 900; $f.Height = 650
$f.ShowInTaskbar = $true
$f.Show(); [System.Windows.Forms.Application]::DoEvents()
if ([La]::GetForegroundWindow() -ne $f.Handle) { [La]::SetForegroundWindow($f.Handle) | Out-Null; [System.Windows.Forms.Application]::DoEvents() }
$launcherFront = [La]::GetForegroundWindow() -eq $f.Handle
$sw = [System.Diagnostics.Stopwatch]::StartNew()
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $Exe; $psi.Arguments = '"' + $File + '"'; $psi.UseShellExecute = $false
$p = [System.Diagnostics.Process]::Start($psi)
$exitMs = $null; $code = $null; $created = $null; $shown = $null; $front = $null; $hiddenFront = $null; $h = [IntPtr]::Zero; $after = @(); $last = "new"
while ($sw.ElapsedMilliseconds -lt $WaitMs) {
  [System.Windows.Forms.Application]::DoEvents()
  if ($null -eq $exitMs -and $p.HasExited) { $exitMs = $sw.ElapsedMilliseconds; $code = $p.ExitCode }
  if ($h -eq [IntPtr]::Zero) { $h = [La]::Find($title); if ($h -ne [IntPtr]::Zero) { $created = $sw.ElapsedMilliseconds } }
  if ($h -ne [IntPtr]::Zero) {
    if ($null -eq $shown -and [La]::IsWindowVisible($h)) { $shown = $sw.ElapsedMilliseconds }
    $isFront = [La]::GetForegroundWindow() -eq $h
    # In front means what the user sees: the foreground window, and visible.
    if ($null -eq $front -and $isFront -and [La]::IsWindowVisible($h)) { $front = $sw.ElapsedMilliseconds }
    if ($null -eq $hiddenFront -and $isFront -and -not [La]::IsWindowVisible($h)) { $hiddenFront = $sw.ElapsedMilliseconds }
  }
  if ($null -ne $front) {
    $now = [La]::GetForegroundWindow()
    $who = $(if ($now -eq $h) { "new" } else { [La]::Who($now) })
    if ($who -ne $last) { $after += "$($sw.ElapsedMilliseconds) ms $who"; $last = $who }
  }
  # Stays in front for -HoldMs after it got there.
  if ($null -ne $front -and $null -ne $exitMs -and $sw.ElapsedMilliseconds -ge $front + $HoldMs) { break }
  Start-Sleep -Milliseconds 25
}
$fg = [La]::GetForegroundWindow()
$out = [ordered]@{
  launcherFront = $launcherFront; exitCode = $code; exitMs = $exitMs
  createdMs = $created; shownMs = $shown; frontMs = $front; hiddenFrontMs = $hiddenFront
  visible = ($h -ne [IntPtr]::Zero -and [La]::IsWindowVisible($h)); minimized = ($h -ne [IntPtr]::Zero -and [La]::IsIconic($h))
  aboveLauncher = ($h -ne [IntPtr]::Zero -and [La]::Above($h, $f.Handle))
  foreground = $(if ($fg -eq $f.Handle) { "launcher" } elseif ($fg -eq $h -and $h -ne [IntPtr]::Zero) { "new" } elseif ([La]::Title($fg).EndsWith(" - MDEdit")) { "other-mdedit" } else { "other" })
  after = ($after -join "; ")
}
$f.Close()
$out | ConvertTo-Json -Compress
