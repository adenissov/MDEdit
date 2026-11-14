//! Windows implementation (§12). The `Platform` trait implementation comes with milestone 9; for now
//! this holds the WebView2 settings the window needs at creation (§9.4).

use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Controller, ICoreWebView2Settings3};
use windows_core::Interface;

/// Turns off WebView2's browser accelerator keys (§9.4): F5 / Ctrl+R (reload, which would drop every
/// unsaved edit), Ctrl+P, Ctrl+F, F12, zoom keys, Back / Forward. Editing keys (Ctrl+C/X/V/Z/Y/A,
/// movement) and the spell checker are not affected.
pub fn disable_browser_accelerator_keys(controller: &ICoreWebView2Controller) -> Result<(), String> {
    unsafe {
        let settings = controller.CoreWebView2().and_then(|w| w.Settings()).map_err(|e| e.to_string())?;
        let settings3: ICoreWebView2Settings3 = settings.cast().map_err(|e| e.to_string())?;
        settings3.SetAreBrowserAcceleratorKeysEnabled(false).map_err(|e| e.to_string())
    }
}
