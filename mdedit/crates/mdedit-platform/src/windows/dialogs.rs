//! Native dialogs (§8.1, §7.6, §11.4): Open, Save As with an "Encoding" combo box (`IFileSaveDialog`
//! plus `IFileDialogCustomize::AddComboBox`, as Notepad does) and a yes / no question for failures
//! outside the webview. Each runs on its own thread with a single-threaded COM apartment and is modal
//! to `owner` (a window handle; 0 for none). The texts come from the caller (TC-7).

use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use ::windows::Win32::Foundation::{HWND, ERROR_CANCELLED};
use ::windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE};
use ::windows::Win32::UI::Shell::Common::COMDLG_FILTERSPEC;
use ::windows::Win32::UI::Shell::{
    FileOpenDialog, FileSaveDialog, IFileDialog, IFileDialogCustomize, IFileOpenDialog, IFileSaveDialog, IShellItem, SHCreateItemFromParsingName, FOS_ALLOWMULTISELECT,
    FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, FOS_OVERWRITEPROMPT, FOS_PATHMUSTEXIST, SIGDN_FILESYSPATH,
};
use ::windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, IDYES, MB_ICONERROR, MB_ICONWARNING, MB_OK, MB_YESNO};
use ::windows::core::{Interface, HRESULT, PCWSTR};

/// A file-type filter: label and pattern (`*.md;*.markdown`).
pub type Filter<'a> = (&'a str, &'a str);

pub struct SaveAs<'a> {
    pub owner: isize,
    pub title: &'a str,
    pub folder: Option<&'a Path>,
    pub file_name: &'a str,
    pub filters: &'a [Filter<'a>],
    /// The filter selected first (zero-based).
    pub filter: usize,
    pub default_extension: &'a str,
    /// The label and items of the dialog's one combo box (none when `encodings` is empty).
    pub encoding_label: &'a str,
    pub encodings: &'a [String],
    /// The encoding selected first (an index into `encodings`).
    pub encoding: usize,
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

fn wide_path(p: &Path) -> Vec<u16> {
    p.as_os_str().encode_wide().chain(Some(0)).collect()
}

/// Runs `f` on a new thread inside a COM apartment.
fn on_com_thread<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
    std::thread::spawn(move || unsafe {
        let init = CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
        let out = f();
        if init.is_ok() {
            CoUninitialize();
        }
        out
    })
    .join()
    .expect("the dialog thread panicked")
}

fn owner(h: isize) -> Option<HWND> {
    (h != 0).then_some(HWND(h as *mut _))
}

fn path_of(item: &IShellItem) -> ::windows::core::Result<PathBuf> {
    unsafe {
        let p = item.GetDisplayName(SIGDN_FILESYSPATH)?;
        let s = p.to_string().unwrap_or_default();
        CoTaskMemFree(Some(p.0 as *const _));
        Ok(PathBuf::from(s))
    }
}

fn cancelled(e: &::windows::core::Error) -> bool {
    e.code() == HRESULT::from_win32(ERROR_CANCELLED.0)
}

/// Sets filters, folder and file name, common to both dialogs. The wide strings must outlive `Show`.
unsafe fn prepare(dialog: &IFileDialog, title: &str, filters: &[Filter], filter: usize, folder: Option<&Path>, keep: &mut Vec<Vec<u16>>) -> ::windows::core::Result<()> {
    unsafe {
        let specs: Vec<COMDLG_FILTERSPEC> = filters
            .iter()
            .map(|(name, spec)| {
                keep.push(wide(name));
                let n = PCWSTR(keep.last().unwrap().as_ptr());
                keep.push(wide(spec));
                COMDLG_FILTERSPEC { pszName: n, pszSpec: PCWSTR(keep.last().unwrap().as_ptr()) }
            })
            .collect();
        dialog.SetFileTypes(&specs)?;
        dialog.SetFileTypeIndex(filter as u32 + 1)?;
        keep.push(wide(title));
        dialog.SetTitle(PCWSTR(keep.last().unwrap().as_ptr()))?;
        if let Some(folder) = folder.filter(|f| f.is_dir()) {
            let w = wide_path(folder);
            if let Ok(item) = SHCreateItemFromParsingName::<_, _, IShellItem>(PCWSTR(w.as_ptr()), None) {
                dialog.SetFolder(&item)?;
            }
        }
        Ok(())
    }
}

/// Save As: the chosen path and encoding index, or `None` when cancelled.
pub fn save_as(opts: &SaveAs) -> Result<Option<(PathBuf, usize)>, String> {
    let (owner_h, title, folder, file_name) = (opts.owner, opts.title.to_string(), opts.folder.map(Path::to_path_buf), opts.file_name.to_string());
    let filters: Vec<(String, String)> = opts.filters.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect();
    let (filter, ext, enc_label, encodings, encoding) = (opts.filter, opts.default_extension.to_string(), opts.encoding_label.to_string(), opts.encodings.to_vec(), opts.encoding);
    on_com_thread(move || unsafe {
        let run = || -> ::windows::core::Result<Option<(PathBuf, usize)>> {
            let dialog: IFileSaveDialog = CoCreateInstance(&FileSaveDialog, None, CLSCTX_INPROC_SERVER)?;
            let base: IFileDialog = dialog.cast()?;
            let mut keep = Vec::new();
            let f: Vec<Filter> = filters.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
            prepare(&base, &title, &f, filter, folder.as_deref(), &mut keep)?;
            base.SetOptions(base.GetOptions()? | FOS_OVERWRITEPROMPT | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST)?;
            keep.push(wide(&ext));
            base.SetDefaultExtension(PCWSTR(keep.last().unwrap().as_ptr()))?;
            keep.push(wide(&file_name));
            base.SetFileName(PCWSTR(keep.last().unwrap().as_ptr()))?;
            let custom: IFileDialogCustomize = dialog.cast()?;
            const GROUP: u32 = 1;
            const COMBO: u32 = 2;
            // The combo box (encodings for Save As, the images choice for an HTML export); none
            // without items.
            if !encodings.is_empty() {
                keep.push(wide(&enc_label));
                custom.StartVisualGroup(GROUP, PCWSTR(keep.last().unwrap().as_ptr()))?;
                custom.AddComboBox(COMBO)?;
                for (i, e) in encodings.iter().enumerate() {
                    keep.push(wide(e));
                    custom.AddControlItem(COMBO, i as u32, PCWSTR(keep.last().unwrap().as_ptr()))?;
                }
                custom.SetSelectedControlItem(COMBO, encoding as u32)?;
                custom.EndVisualGroup()?;
            }
            if let Err(e) = base.Show(owner(owner_h)) {
                return if cancelled(&e) { Ok(None) } else { Err(e) };
            }
            let path = path_of(&base.GetResult()?)?;
            let chosen = if encodings.is_empty() { 0 } else { custom.GetSelectedControlItem(COMBO).unwrap_or(encoding as u32) as usize };
            Ok(Some((path, chosen)))
        };
        run().map_err(|e| e.message())
    })
}

/// Open: the chosen files (several with `multiple`), empty when cancelled.
pub fn open(owner_h: isize, title: &str, filters: &[Filter], folder: Option<&Path>, multiple: bool) -> Result<Vec<PathBuf>, String> {
    let (title, folder) = (title.to_string(), folder.map(Path::to_path_buf));
    let filters: Vec<(String, String)> = filters.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect();
    on_com_thread(move || unsafe {
        let run = || -> ::windows::core::Result<Vec<PathBuf>> {
            let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
            let base: IFileDialog = dialog.cast()?;
            let mut keep = Vec::new();
            let f: Vec<Filter> = filters.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
            prepare(&base, &title, &f, 0, folder.as_deref(), &mut keep)?;
            let mut options = base.GetOptions()? | FOS_FILEMUSTEXIST | FOS_FORCEFILESYSTEM;
            if multiple {
                options |= FOS_ALLOWMULTISELECT;
            }
            base.SetOptions(options)?;
            if let Err(e) = base.Show(owner(owner_h)) {
                return if cancelled(&e) { Ok(Vec::new()) } else { Err(e) };
            }
            let items = dialog.GetResults()?;
            let mut out = Vec::new();
            for i in 0..items.GetCount()? {
                out.push(path_of(&items.GetItemAt(i)?)?);
            }
            Ok(out)
        };
        run().map_err(|e| e.message())
    })
}

/// An error message with OK, modal to `owner`.
pub fn inform(owner_h: isize, title: &str, text: &str) {
    let (t, x) = (wide(title), wide(text));
    on_com_thread(move || unsafe {
        MessageBoxW(owner(owner_h), PCWSTR(x.as_ptr()), PCWSTR(t.as_ptr()), MB_OK | MB_ICONERROR);
    })
}

/// A warning with Yes and No, modal to `owner`; true for Yes.
pub fn confirm(owner_h: isize, title: &str, text: &str) -> bool {
    let (t, x) = (wide(title), wide(text));
    on_com_thread(move || unsafe { MessageBoxW(owner(owner_h), PCWSTR(x.as_ptr()), PCWSTR(t.as_ptr()), MB_YESNO | MB_ICONWARNING) == IDYES })
}
