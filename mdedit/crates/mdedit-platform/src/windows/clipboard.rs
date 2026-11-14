//! Reading the clipboard (§6.7: Edit > Paste from the menu has no paste event, so the page asks Rust
//! for the clipboard's text and HTML) and opening links in the user's browser (§9.3 `open_external`).

use ::windows::Win32::Foundation::{HANDLE, HGLOBAL};
use ::windows::Win32::System::DataExchange::{CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW};
use ::windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
use ::windows::core::w;

const CF_UNICODETEXT: u32 = 13;

/// What the clipboard holds as text and as HTML (the fragment of the "HTML Format" entry).
#[derive(Debug, Default, Clone, PartialEq)]
pub struct ClipboardContent {
    pub text: Option<String>,
    pub html: Option<String>,
}

/// Reads the clipboard; another program may hold it open for a moment, so this tries a few times.
pub fn read() -> Result<ClipboardContent, String> {
    unsafe {
        let mut opened = false;
        for _ in 0..10 {
            if OpenClipboard(None).is_ok() {
                opened = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        if !opened {
            return Err("the clipboard is in use".into());
        }
        let out = ClipboardContent { text: data(CF_UNICODETEXT).map(|b| utf16_text(&b)), html: data(RegisterClipboardFormatW(w!("HTML Format"))).and_then(|b| html_fragment(&b)) };
        let _ = CloseClipboard();
        Ok(out)
    }
}

unsafe fn data(format: u32) -> Option<Vec<u8>> {
    unsafe {
        if format == 0 || IsClipboardFormatAvailable(format).is_err() {
            return None;
        }
        let handle: HANDLE = GetClipboardData(format).ok()?;
        let global = HGLOBAL(handle.0);
        let size = GlobalSize(global);
        let ptr = GlobalLock(global) as *const u8;
        if ptr.is_null() {
            return None;
        }
        let bytes = std::slice::from_raw_parts(ptr, size).to_vec();
        let _ = GlobalUnlock(global);
        Some(bytes)
    }
}

/// CF_UNICODETEXT: UTF-16, ending at the first NUL.
fn utf16_text(bytes: &[u8]) -> String {
    let units: Vec<u16> = bytes.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).take_while(|&u| u != 0).collect();
    String::from_utf16_lossy(&units)
}

/// "HTML Format": a header of `Name:value` lines whose `StartFragment` / `EndFragment` are byte
/// offsets of the copied part inside the UTF-8 data.
pub fn html_fragment(bytes: &[u8]) -> Option<String> {
    let end = bytes.iter().position(|&b| b == 0).unwrap_or(bytes.len());
    let data = &bytes[..end];
    let header = String::from_utf8_lossy(&data[..data.len().min(1024)]);
    let offset = |name: &str| -> Option<usize> {
        let at = header.find(name)? + name.len();
        header[at..].trim_start_matches(':').chars().take_while(|c| c.is_ascii_digit()).collect::<String>().parse().ok()
    };
    match (offset("StartFragment"), offset("EndFragment")) {
        (Some(a), Some(b)) if a <= b && b <= data.len() => Some(String::from_utf8_lossy(&data[a..b]).into_owned()),
        _ => {
            let start = offset("StartHTML")?;
            (start <= data.len()).then(|| String::from_utf8_lossy(&data[start..]).into_owned())
        }
    }
}

/// Whether `url` may be handed to the shell: `http`, `https` or `mailto` only, nothing that could be
/// read as a command line or a local path (§9.3).
pub fn is_external_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    let scheme_ok = lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:");
    scheme_ok && url.len() < 8192 && !url.chars().any(|c| c.is_control() || c == '"')
}

/// Opens a link in the user's browser or mail program.
pub fn open_external(url: &str) -> Result<(), String> {
    use ::windows::Win32::UI::Shell::ShellExecuteW;
    use ::windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    if !is_external_url(url) {
        return Err("not an http, https or mailto link".into());
    }
    let wide: Vec<u16> = url.encode_utf16().chain(Some(0)).collect();
    let r = unsafe { ShellExecuteW(None, w!("open"), ::windows::core::PCWSTR(wide.as_ptr()), None, None, SW_SHOWNORMAL) };
    if r.0 as isize > 32 { Ok(()) } else { Err(format!("ShellExecute failed ({})", r.0 as isize)) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_fragment_of_html_format() {
        let body = "<html><body><!--StartFragment--><b>bold</b> text<!--EndFragment--></body></html>";
        let head_len = 105;
        let start = head_len + body.find("<b>").unwrap();
        let end = head_len + body.find("<!--EndFragment").unwrap();
        let head = format!("Version:0.9\r\nStartHTML:{:010}\r\nEndHTML:{:010}\r\nStartFragment:{:010}\r\nEndFragment:{:010}\r\n", head_len, head_len + body.len(), start, end);
        assert_eq!(head.len(), head_len);
        let data = format!("{head}{body}\0");
        assert_eq!(html_fragment(data.as_bytes()).as_deref(), Some("<b>bold</b> text"));
    }

    #[test]
    fn only_web_and_mail_links_go_to_the_shell() {
        assert!(is_external_url("https://github.com/x"));
        assert!(is_external_url("mailto:a@b.c"));
        for bad in ["file:///C:/Windows/notepad.exe", "C:\\Windows\\notepad.exe", "javascript:alert(1)", "ms-settings:", "https://x\"y", "http://a\nb", "calc"] {
            assert!(!is_external_url(bad), "{bad}");
        }
    }

    #[test]
    fn utf16_text_stops_at_nul() {
        let bytes: Vec<u8> = "héllo\0junk".encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
        assert_eq!(utf16_text(&bytes), "héllo");
    }
}
