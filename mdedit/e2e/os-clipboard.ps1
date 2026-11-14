# Saves (-Save) or restores (-Restore) the whole Windows clipboard to / from the folder -Dir: every
# format whose data is memory (text in every encoding, HTML, RTF, PNG, DIB pictures, copied files,
# application formats), byte for byte, with registered formats kept by name. Used only by end-to-end
# runs that opt in to clipboard checks (MDEDIT_E2E_CLIPBOARD=1, review F3); the restore is marked so
# that it does not enter the clipboard history. Formats held as GDI objects (bitmap and metafile
# handles) are not copied: Windows makes the bitmap again from the DIB. Prints "saved N", "restored N"
# or an error.
param([Parameter(Mandatory)] [string] $Dir, [switch] $Save, [switch] $Restore)
Add-Type @"
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
public static class Clip {
  [DllImport("user32.dll", SetLastError = true)] static extern bool OpenClipboard(IntPtr h);
  [DllImport("user32.dll")] static extern bool CloseClipboard();
  [DllImport("user32.dll")] static extern bool EmptyClipboard();
  [DllImport("user32.dll")] static extern uint EnumClipboardFormats(uint f);
  [DllImport("user32.dll")] static extern IntPtr GetClipboardData(uint f);
  [DllImport("user32.dll")] static extern IntPtr SetClipboardData(uint f, IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClipboardFormatName(uint f, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterClipboardFormat(string name);
  [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr h);
  [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr h);
  [DllImport("kernel32.dll")] static extern UIntPtr GlobalSize(IntPtr h);
  [DllImport("kernel32.dll")] static extern IntPtr GlobalAlloc(uint flags, UIntPtr size);

  static bool Open() {
    for (int i = 0; i < 50; i++) { if (OpenClipboard(IntPtr.Zero)) return true; System.Threading.Thread.Sleep(40); }
    return false;
  }
  // Handles that are GDI objects, not memory: CF_BITMAP, CF_METAFILEPICT, CF_PALETTE, CF_ENHMETAFILE,
  // the display formats, and the private and GDI-object ranges.
  static bool IsGdi(uint f) {
    return f == 2 || f == 3 || f == 9 || f == 14 || f == 0x80 || f == 0x82 || f == 0x83 || f == 0x8E || (f >= 0x200 && f <= 0x3FF);
  }

  public static string Save(string dir) {
    Directory.CreateDirectory(dir);
    if (!Open()) return "error: the clipboard is in use";
    var index = new List<string>();
    try {
      uint f = 0; int n = 0;
      while ((f = EnumClipboardFormats(f)) != 0) {
        if (IsGdi(f)) continue;
        IntPtr h = GetClipboardData(f);
        if (h == IntPtr.Zero) continue;
        long size = (long)GlobalSize(h).ToUInt64();
        IntPtr p = GlobalLock(h);
        if (p == IntPtr.Zero) continue;
        byte[] data = new byte[size];
        Marshal.Copy(p, data, 0, (int)size);
        GlobalUnlock(h);
        string name = "";
        if (f >= 0xC000) { var sb = new StringBuilder(256); GetClipboardFormatName(f, sb, 256); name = sb.ToString(); }
        string file = "f" + (n++) + ".bin";
        File.WriteAllBytes(Path.Combine(dir, file), data);
        index.Add(f + "\t" + name + "\t" + file);
      }
    } finally { CloseClipboard(); }
    File.WriteAllLines(Path.Combine(dir, "index.txt"), index.ToArray(), new UTF8Encoding(false));
    return "saved " + index.Count;
  }

  public static string Restore(string dir) {
    string[] index = File.ReadAllLines(Path.Combine(dir, "index.txt"), Encoding.UTF8);
    if (!Open()) return "error: the clipboard is in use";
    int n = 0;
    try {
      EmptyClipboard();
      foreach (string line in index) {
        if (line.Length == 0) continue;
        string[] p = line.Split('\t');
        uint f = p[1].Length > 0 ? RegisterClipboardFormat(p[1]) : uint.Parse(p[0]);
        byte[] data = File.ReadAllBytes(Path.Combine(dir, p[2]));
        IntPtr h = GlobalAlloc(0x0002, (UIntPtr)Math.Max(1, data.Length));
        IntPtr q = GlobalLock(h);
        Marshal.Copy(data, 0, q, data.Length);
        GlobalUnlock(h);
        if (SetClipboardData(f, h) != IntPtr.Zero) n++;
      }
      // Keep the restore out of the clipboard history (it is the user's own content again).
      uint ex = RegisterClipboardFormat("ExcludeClipboardContentFromMonitorProcessing");
      IntPtr e = GlobalAlloc(0x0002, (UIntPtr)1);
      SetClipboardData(ex, e);
    } finally { CloseClipboard(); }
    return "restored " + n;
  }
}
"@
if ($Save) { Write-Output ([Clip]::Save($Dir)) }
elseif ($Restore) { Write-Output ([Clip]::Restore($Dir)) }
else { Write-Output "error: -Save or -Restore" }
