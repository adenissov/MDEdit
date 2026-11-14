//! Printing through WebView2 (ARCHITECTURE §10.3; EX-2, EX-4): the page shows its print overlay, then
//! one of these prints the main webview. Every function here must run on the window's UI thread
//! (inside `with_webview`); the completion callbacks run there too.
//!
//! - `print_to_pdf`: `ICoreWebView2_7::PrintToPdf` with the page size, orientation and margins of Page
//!   Setup and backgrounds on. The browser's own header and footer stay off: the page writes them as
//!   CSS page-margin boxes.
//! - `show_print_ui`: `ICoreWebView2_16::ShowPrintUI` with the browser's print-preview dialog, where
//!   the user picks the printer and its settings (the dialog takes no settings from the host).
//! - `print_to_printer`: `ICoreWebView2_16::Print` to a named printer without a dialog. The shipped
//!   application does not use it; the end-to-end build prints to "Microsoft Print to PDF" with it, so
//!   no physical printer is ever involved.

use std::path::Path;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Controller, ICoreWebView2Environment, ICoreWebView2Environment6, ICoreWebView2PrintSettings, ICoreWebView2PrintSettings2, ICoreWebView2_16, ICoreWebView2_7,
    COREWEBVIEW2_PRINT_DIALOG_KIND_BROWSER, COREWEBVIEW2_PRINT_MEDIA_SIZE_CUSTOM, COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE, COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT, COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE,
    COREWEBVIEW2_PRINT_STATUS_SUCCEEDED,
};
use webview2_com::{PrintCompletedHandler, PrintToPdfCompletedHandler};
use windows_core::{Interface, HSTRING};

/// The page of Page Setup, in inches (WebView2's unit).
#[derive(Clone, Debug, PartialEq)]
pub struct PageSettings {
    /// Portrait width and height of the paper.
    pub width: f64,
    pub height: f64,
    pub landscape: bool,
    /// Top, right, bottom, left.
    pub margins: [f64; 4],
    /// The browser's own header and footer (date, title, address, page). Off for MDEdit's PDFs; the
    /// end-to-end tests switch it on to print as the print dialog does by default.
    pub browser_header_footer: bool,
}

/// Called once, on the UI thread, with the outcome.
pub type Done = Box<dyn FnOnce(Result<(), String>) + Send>;

fn settings(env: &ICoreWebView2Environment, page: &PageSettings) -> Result<ICoreWebView2PrintSettings, String> {
    unsafe {
        let env6: ICoreWebView2Environment6 = env.cast().map_err(|e| e.to_string())?;
        let s = env6.CreatePrintSettings().map_err(|e| e.to_string())?;
        s.SetOrientation(if page.landscape { COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE } else { COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT }).map_err(|e| e.to_string())?;
        s.SetPageWidth(page.width).map_err(|e| e.to_string())?;
        s.SetPageHeight(page.height).map_err(|e| e.to_string())?;
        let [top, right, bottom, left] = page.margins;
        s.SetMarginTop(top).map_err(|e| e.to_string())?;
        s.SetMarginRight(right).map_err(|e| e.to_string())?;
        s.SetMarginBottom(bottom).map_err(|e| e.to_string())?;
        s.SetMarginLeft(left).map_err(|e| e.to_string())?;
        s.SetScaleFactor(1.0).map_err(|e| e.to_string())?;
        s.SetShouldPrintBackgrounds(true).map_err(|e| e.to_string())?;
        s.SetShouldPrintHeaderAndFooter(page.browser_header_footer).map_err(|e| e.to_string())?;
        s.SetShouldPrintSelectionOnly(false).map_err(|e| e.to_string())?;
        Ok(s)
    }
}

/// Prints the page to `path` as PDF; `done` gets the outcome.
pub fn print_to_pdf(controller: &ICoreWebView2Controller, env: &ICoreWebView2Environment, path: &Path, page: &PageSettings, done: Done) -> Result<(), String> {
    unsafe {
        let webview: ICoreWebView2_7 = controller.CoreWebView2().and_then(|w| w.cast()).map_err(|e| e.to_string())?;
        let s = settings(env, page)?;
        let mut done = Some(done);
        let handler = PrintToPdfCompletedHandler::create(Box::new(move |result, ok| {
            let outcome = match result {
                Ok(()) if ok => Ok(()),
                Ok(()) => Err("the PDF was not written".to_string()),
                Err(e) => Err(e.to_string()),
            };
            if let Some(d) = done.take() {
                d(outcome);
            }
            Ok(())
        }));
        webview.PrintToPdf(&HSTRING::from(path.as_os_str()), &s, &handler).map_err(|e| e.to_string())
    }
}

/// Opens the browser's print-preview dialog (EX-4). It returns at once; the dialog is modal to the page.
pub fn show_print_ui(controller: &ICoreWebView2Controller) -> Result<(), String> {
    unsafe {
        let webview: ICoreWebView2_16 = controller.CoreWebView2().and_then(|w| w.cast()).map_err(|e| e.to_string())?;
        webview.ShowPrintUI(COREWEBVIEW2_PRINT_DIALOG_KIND_BROWSER).map_err(|e| e.to_string())
    }
}

/// Prints the page to the printer named `printer` without a dialog.
pub fn print_to_printer(controller: &ICoreWebView2Controller, env: &ICoreWebView2Environment, printer: &str, page: &PageSettings, done: Done) -> Result<(), String> {
    unsafe {
        let webview: ICoreWebView2_16 = controller.CoreWebView2().and_then(|w| w.cast()).map_err(|e| e.to_string())?;
        let s = settings(env, page)?;
        let s2: ICoreWebView2PrintSettings2 = s.cast().map_err(|e| e.to_string())?;
        s2.SetPrinterName(&HSTRING::from(printer)).map_err(|e| e.to_string())?;
        // Without this the printer's default paper is used and the page size is ignored (milestone 8
        // spike: Letter instead of A4 on "Microsoft Print to PDF").
        s2.SetMediaSize(COREWEBVIEW2_PRINT_MEDIA_SIZE_CUSTOM).map_err(|e| e.to_string())?;
        let mut done = Some(done);
        let handler = PrintCompletedHandler::create(Box::new(move |result, status| {
            let outcome = match result {
                Ok(()) if status == COREWEBVIEW2_PRINT_STATUS_SUCCEEDED => Ok(()),
                Ok(()) if status == COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE => Err("printer-unavailable".to_string()),
                Ok(()) => Err(format!("print failed ({})", status.0)),
                Err(e) => Err(e.to_string()),
            };
            if let Some(d) = done.take() {
                d(outcome);
            }
            Ok(())
        }));
        webview.Print(&s, &handler).map_err(|e| e.to_string())
    }
}

/// The paper size of the user's locale (`LOCALE_IPAPERSIZE`): Letter (1) or, for any other value, A4.
pub fn locale_uses_letter() -> bool {
    use ::windows::Win32::Globalization::{GetLocaleInfoEx, LOCALE_IPAPERSIZE, LOCALE_RETURN_NUMBER};
    let mut buf = [0u16; 2];
    // LOCALE_NAME_USER_DEFAULT is a null name.
    let n = unsafe { GetLocaleInfoEx(windows_core::PCWSTR::null(), LOCALE_IPAPERSIZE | LOCALE_RETURN_NUMBER, Some(&mut buf)) };
    n == 2 && buf[0] == 1
}
