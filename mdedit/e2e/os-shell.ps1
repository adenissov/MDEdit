# The shell's view of a file type, for the milestone 9 tests (W-1, W-4). Only ever used with the
# tests' own ProgID and extensions (MDEditTest.Document, .mdetest, .mdetest2); refuses anything else.
# Sends no input; never changes a default app (IAssocHandler::MakeDefault is never called).
#   -Action command  -ProgId MDEditTest.Document        the open command the shell resolves (AssocQueryString)
#   -Action handlers -Ext .mdetest                      the "Open with" handlers: [{name (exe), ui}]
#   -Action openWith -Ext .mdetest -Handler <exe> -File <file>
#                                                       Open with > that handler (IAssocHandler::Invoke), as Explorer does
#   -Action exec     -ProgId MDEditTest.Document -File <file>
#                                                       ShellExecuteEx through the ProgID's open verb (a double-click
#                                                       once the user has chosen the app as the default)
param([Parameter(Mandatory)] [string] $Action, [string] $ProgId = "", [string] $Ext = "", [string] $Handler = "", [string] $File = "")
$ErrorActionPreference = "Stop"
if (($ProgId -and $ProgId -ne "MDEditTest.Document") -or ($Ext -and $Ext -notin @(".mdetest", ".mdetest2"))) { Write-Output '{"error":"only the tests'' own names"}'; exit 2 }
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
[ComImport, Guid("973810ae-9599-4b88-9e4d-6ee98c9552da"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IEnumAssocHandlers { [PreserveSig] int Next(uint celt, [MarshalAs(UnmanagedType.Interface)] out IAssocHandler h, out uint fetched); }
[ComImport, Guid("F04061AC-1659-4a3f-A954-775AA57FC083"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IAssocHandler {
  void GetName([MarshalAs(UnmanagedType.LPWStr)] out string name);
  void GetUIName([MarshalAs(UnmanagedType.LPWStr)] out string name);
  void GetIconLocation([MarshalAs(UnmanagedType.LPWStr)] out string path, out int index);
  [PreserveSig] int IsRecommended();
  void MakeDefault_NeverCalled([MarshalAs(UnmanagedType.LPWStr)] string description);
  void Invoke([MarshalAs(UnmanagedType.Interface)] object dataObject);
}
[ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IShellItemB {
  void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
}
public static class ShellAssoc {
  [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)]
  static extern int AssocQueryStringW(int flags, int str, string assoc, string extra, StringBuilder outStr, ref uint len);
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHAssocEnumHandlers(string ext, int filter, out IEnumAssocHandlers e);
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr pbc, ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out IShellItemB item);
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct SHELLEXECUTEINFO {
    public int cbSize; public uint fMask; public IntPtr hwnd; public string lpVerb; public string lpFile; public string lpParameters;
    public string lpDirectory; public int nShow; public IntPtr hInstApp; public IntPtr lpIDList; public string lpClass; public IntPtr hkeyClass;
    public uint dwHotKey; public IntPtr hIcon; public IntPtr hProcess;
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool ShellExecuteExW(ref SHELLEXECUTEINFO info);
  public static string Command(string progId) {
    uint len = 2048; var sb = new StringBuilder(2048);
    int hr = AssocQueryStringW(0, 1 /* ASSOCSTR_COMMAND */, progId, "open", sb, ref len);
    return hr == 0 ? sb.ToString() : null;
  }
  public static List<string[]> Handlers(string ext) {
    var list = new List<string[]>();
    IEnumAssocHandlers e; SHAssocEnumHandlers(ext, 0 /* ASSOC_FILTER_NONE */, out e);
    IAssocHandler h; uint n;
    while (e.Next(1, out h, out n) == 0 && n == 1) {
      string name, ui; h.GetName(out name); h.GetUIName(out ui);
      list.Add(new[] { name, ui, h.IsRecommended() == 0 ? "1" : "0" });
    }
    return list;
  }
  public static bool OpenWith(string ext, string handler, string file) {
    IEnumAssocHandlers e; SHAssocEnumHandlers(ext, 0, out e);
    IAssocHandler h; uint n;
    while (e.Next(1, out h, out n) == 0 && n == 1) {
      string name; h.GetName(out name);
      if (!String.Equals(name, handler, StringComparison.OrdinalIgnoreCase)) continue;
      var iidItem = new Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe");
      IShellItemB item; SHCreateItemFromParsingName(file, IntPtr.Zero, ref iidItem, out item);
      var bhid = new Guid("b8c0bd9f-ed24-455c-83e6-d5390c4fe8c4"); var iid = new Guid("0000010e-0000-0000-C000-000000000046");
      IntPtr p; item.BindToHandler(IntPtr.Zero, ref bhid, ref iid, out p);
      var dataObject = Marshal.GetObjectForIUnknown(p); Marshal.Release(p);
      h.Invoke(dataObject);
      return true;
    }
    return false;
  }
  public static bool Exec(string progId, string file) {
    var i = new SHELLEXECUTEINFO();
    i.cbSize = Marshal.SizeOf(typeof(SHELLEXECUTEINFO));
    i.fMask = 0x1 /* CLASSNAME */ | 0x100 /* NOASYNC */ | 0x400 /* FLAG_NO_UI */;
    i.lpVerb = "open"; i.lpFile = file; i.lpClass = progId; i.nShow = 1;
    return ShellExecuteExW(ref i);
  }
}
"@
switch ($Action) {
  "command" { Write-Output (@{ command = [ShellAssoc]::Command($ProgId) } | ConvertTo-Json -Compress) }
  "handlers" { $l = [ShellAssoc]::Handlers($Ext) | ForEach-Object { @{ name = $_[0]; ui = $_[1]; recommended = $_[2] -eq "1" } }; Write-Output (@{ handlers = @($l) } | ConvertTo-Json -Compress -Depth 4) }
  "openWith" { $ok = [ShellAssoc]::OpenWith($Ext, $Handler, $File); Start-Sleep -Milliseconds 1500; Write-Output (@{ ok = $ok } | ConvertTo-Json -Compress) }
  "exec" { $ok = [ShellAssoc]::Exec($ProgId, $File); Start-Sleep -Milliseconds 500; Write-Output (@{ ok = $ok } | ConvertTo-Json -Compress) }
  default { Write-Output '{"error":"unknown action"}'; exit 2 }
}
