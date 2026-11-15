# The jump list of one AppUserModelID, as the taskbar reads it (IApplicationDocumentLists, F-9):
#   -Action list      -AppId <id>                 prints the Recent items as JSON {"items": [paths]}
#   -Action removeAll -AppId <id>                 empties that AppID's lists (IApplicationDestinations)
#   -Action remove    -AppId <id> -File <path>    removes one item from that AppID's lists
#   -Action add       -AppId <id> -File <path>    SHAddToRecentDocs(SHARD_APPIDINFO), as MDEdit does
# Only ever used with the tests' own AppID (MDEdit.Test) and files in the tests' own folders; sends no
# input and shows nothing.
param([Parameter(Mandatory)] [string] $Action, [Parameter(Mandatory)] [string] $AppId, [string] $File = "")
$ErrorActionPreference = "Stop"
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
[ComImport, Guid("12337d35-94c6-48a0-bce7-6a9c69d4d600"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IApplicationDestinations {
  void SetAppID([MarshalAs(UnmanagedType.LPWStr)] string id);
  void RemoveDestination([MarshalAs(UnmanagedType.IUnknown)] object punk);
  void RemoveAllDestinations();
}
[ComImport, Guid("3c594f9f-9f30-47a1-979a-c9e83d3d0a06"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IApplicationDocumentLists {
  void SetAppID([MarshalAs(UnmanagedType.LPWStr)] string id);
  [PreserveSig] int GetList(int type, uint count, ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out object ppv);
}
[ComImport, Guid("92CA9DCD-5622-4bba-A805-5E9F541BD8C9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IObjectArray {
  void GetCount(out uint n);
  void GetAt(uint i, ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out object ppv);
}
[ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IShellItem {
  void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
  void GetParent(out IShellItem ppsi);
  void GetDisplayName(uint sigdn, [MarshalAs(UnmanagedType.LPWStr)] out string name);
  void GetAttributes(uint mask, out uint attribs);
  void Compare(IShellItem psi, uint hint, out int order);
}
public static class JumpList {
  static readonly Guid CLSID_Destinations = new Guid("86c14003-4d6b-4ef3-a7b4-0506663b2e68");
  static readonly Guid CLSID_Lists = new Guid("86bec222-30f2-47e0-9f25-60d11cd75c28");
  static Guid IID_IObjectArray = new Guid("92CA9DCD-5622-4bba-A805-5E9F541BD8C9");
  static Guid IID_IShellItem = new Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe");
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr pbc, ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out IShellItem item);
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct SHARDAPPIDINFO { public IntPtr psi; [MarshalAs(UnmanagedType.LPWStr)] public string appId; }
  [DllImport("shell32.dll")] static extern void SHAddToRecentDocs(uint flags, ref SHARDAPPIDINFO info);
  static IShellItem Item(string path) { IShellItem i; SHCreateItemFromParsingName(path, IntPtr.Zero, ref IID_IShellItem, out i); return i; }
  public static List<string> List(string appId) {
    var lists = (IApplicationDocumentLists)Activator.CreateInstance(Type.GetTypeFromCLSID(CLSID_Lists));
    lists.SetAppID(appId);
    object o;
    var out_ = new List<string>();
    if (lists.GetList(0, 0, ref IID_IObjectArray, out o) != 0 || o == null) return out_;
    var arr = (IObjectArray)o;
    uint n; arr.GetCount(out n);
    for (uint i = 0; i < n; i++) {
      object it; arr.GetAt(i, ref IID_IShellItem, out it);
      string name; try { ((IShellItem)it).GetDisplayName(0x80058000, out name); } catch { ((IShellItem)it).GetDisplayName(0x80028000, out name); }
      out_.Add(name);
    }
    return out_;
  }
  public static void RemoveAll(string appId) {
    var d = (IApplicationDestinations)Activator.CreateInstance(Type.GetTypeFromCLSID(CLSID_Destinations));
    d.SetAppID(appId);
    d.RemoveAllDestinations();
  }
  public static void Remove(string appId, string path) {
    var d = (IApplicationDestinations)Activator.CreateInstance(Type.GetTypeFromCLSID(CLSID_Destinations));
    d.SetAppID(appId);
    d.RemoveDestination(Item(path));
  }
  public static void Add(string appId, string path) {
    var item = Item(path);
    var info = new SHARDAPPIDINFO { psi = Marshal.GetComInterfaceForObject(item, typeof(IShellItem)), appId = appId };
    try { SHAddToRecentDocs(4, ref info); } finally { Marshal.Release(info.psi); }
  }
}
"@
if ($AppId -notlike "MDEdit.Test*") { Write-Output '{"error":"only the tests'' own AppID"}'; exit 2 }
switch ($Action) {
  "list" { $items = [JumpList]::List($AppId); Write-Output (@{ items = @($items) } | ConvertTo-Json -Compress) }
  "removeAll" { [JumpList]::RemoveAll($AppId); Write-Output '{"ok":true}' }
  "remove" { [JumpList]::Remove($AppId, $File); Write-Output '{"ok":true}' }
  # The shell finishes the work on a thread of this process: give it time before exiting.
  "add" { [JumpList]::Add($AppId, $File); Start-Sleep -Seconds 3; Write-Output '{"ok":true}' }
  default { Write-Output '{"error":"unknown action"}'; exit 2 }
}
