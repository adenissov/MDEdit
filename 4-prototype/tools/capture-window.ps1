# Real screen capture of the main window of a process (what the user sees, including native popups over it).
param([int]$ProcessId, [string]$Out, [int]$Pad = 0)
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System; using System.Runtime.InteropServices;
public class W32 { [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r); public struct RECT { public int L,T,R,B; } }
'@
$p = Get-Process -Id $ProcessId
$r = New-Object W32+RECT
[W32]::GetWindowRect($p.MainWindowHandle, [ref]$r) | Out-Null
$L = $r.L - $Pad; $T = $r.T - $Pad; $Wd = $r.R - $r.L + 2 * $Pad; $Ht = $r.B - $r.T + 2 * $Pad
$b = New-Object System.Drawing.Bitmap $Wd, $Ht
$g = [System.Drawing.Graphics]::FromImage($b)
$g.CopyFromScreen($L, $T, 0, 0, $b.Size)
$b.Save($Out)
"$L,$T,$Wd,$Ht"
