//! `settings` commands (§7.3, §11.5): the page reads the settings with `session_init` and changes them
//! with `settings_set {patch}`. Theme and zoom are application-wide: a change is applied to every
//! window at once (the title bar and WebView2's own UI through `set_theme`, the zoom factor through
//! `set_zoom`), saved, and announced to every page with `settings-changed`.

use crate::error::{CmdError, CmdResult};
use crate::session::Sessions;
use crate::settings::Settings;
use crate::state::AppState;
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, EventTarget, Manager, WebviewWindow};

pub const ZOOM_MIN: f64 = 0.5;
pub const ZOOM_MAX: f64 = 4.0;

/// The settings the page knows (§11.5), with their defaults. Recent files and the rest of the file
/// stay on the Rust side.
pub fn ui_settings(s: &Settings) -> Value {
    let theme = s.get("theme").and_then(Value::as_str).filter(|t| matches!(*t, "system" | "light" | "dark")).unwrap_or("system");
    let flag = |v: Option<&Value>, default: bool| v.and_then(Value::as_bool).unwrap_or(default);
    let raw = s.get("raw").cloned().unwrap_or(json!({}));
    json!({
        "theme": theme,
        "zoom": clamp_zoom(s.get("zoom").and_then(Value::as_f64).unwrap_or(1.0)),
        "showToolbar": flag(s.get("showToolbar"), true),
        "showStatusBar": flag(s.get("showStatusBar"), true),
        "raw": {"lineNumbers": flag(raw.get("lineNumbers"), true), "wordWrap": flag(raw.get("wordWrap"), true)},
        "convertTyping": flag(s.get("convertTyping"), true),
        "imagesFolder": s.get("imagesFolder").and_then(Value::as_str).and_then(crate::images::valid_images_folder).unwrap_or_else(|| "images".into()),
        "alwaysLoadRemote": flag(s.get("alwaysLoadRemote"), false),
        "pageSetup": page_setup(s.get("pageSetup")),
    })
}

/// Paper sizes of Page Setup (EX-2, EX-4), portrait width and height in millimetres.
pub const PAPER: [(&str, f64, f64); 2] = [("a4", 210.0, 297.0), ("letter", 215.9, 279.4)];

/// The paper size of the user's locale: Letter where Windows says so, otherwise A4 (§10.3).
pub fn default_paper() -> &'static str {
    #[cfg(windows)]
    if mdedit_platform::windows::print::locale_uses_letter() {
        return "letter";
    }
    "a4"
}

/// Page Setup as stored, checked, with its defaults: `{size, landscape, margins: [top, right,
/// bottom, left] in mm, header, footer}`. The header prints the document's title, the footer the page
/// number.
pub fn page_setup(v: Option<&Value>) -> Value {
    let v = v.cloned().unwrap_or(json!({}));
    let size: String = v.get("size").and_then(Value::as_str).filter(|s| PAPER.iter().any(|p| p.0 == *s)).map(String::from).unwrap_or_else(|| default_paper().to_string());
    let given: Option<Vec<Value>> = v.get("margins").and_then(Value::as_array).cloned();
    let margins: Vec<f64> = match given {
        Some(m) if m.len() == 4 && m.iter().all(|x| x.as_f64().is_some_and(|x| x.is_finite())) => m.iter().map(|x| clamp_margin(x.as_f64().unwrap_or(20.0))).collect(),
        _ => vec![20.0; 4],
    };
    let flag = |k: &str, d: bool| v.get(k).and_then(Value::as_bool).unwrap_or(d);
    let (landscape, header, footer) = (flag("landscape", false), flag("header", false), flag("footer", true));
    json!({
        "size": size,
        "landscape": landscape,
        "margins": margins,
        "header": header,
        "footer": footer,
    })
}

/// Margins are 0–60 mm, to a tenth of a millimetre.
pub fn clamp_margin(mm: f64) -> f64 {
    (mm.clamp(0.0, 60.0) * 10.0).round() / 10.0
}

pub fn clamp_zoom(z: f64) -> f64 {
    if z.is_finite() { (z.clamp(ZOOM_MIN, ZOOM_MAX) * 100.0).round() / 100.0 } else { 1.0 }
}

/// Checks a patch and turns it into the values to store: unknown keys and wrong types are refused,
/// the zoom is clamped to 50–400 % (V-8).
pub fn validate(patch: &Value) -> Result<Vec<(&'static str, Value)>, String> {
    let obj = patch.as_object().ok_or("settings_set needs an object")?;
    let mut out = Vec::new();
    for (k, v) in obj {
        match k.as_str() {
            "theme" => match v.as_str() {
                Some(t @ ("system" | "light" | "dark")) => out.push(("theme", json!(t))),
                _ => return Err(format!("bad theme {v}")),
            },
            "zoom" => out.push(("zoom", json!(clamp_zoom(v.as_f64().ok_or("zoom must be a number")?)))),
            "showToolbar" | "showStatusBar" | "convertTyping" | "alwaysLoadRemote" => {
                let b = v.as_bool().ok_or("must be true or false")?;
                let key = match k.as_str() {
                    "showToolbar" => "showToolbar",
                    "showStatusBar" => "showStatusBar",
                    "convertTyping" => "convertTyping",
                    _ => "alwaysLoadRemote",
                };
                out.push((key, json!(b)));
            }
            // A folder inside the document's folder (IMG-2); never a path elsewhere.
            "imagesFolder" => out.push(("imagesFolder", json!(v.as_str().and_then(crate::images::valid_images_folder).ok_or("the images folder must be a folder name inside the document's folder")?))),
            "pageSetup" => {
                let o = v.as_object().ok_or("pageSetup must be an object")?;
                for (pk, pv) in o {
                    let ok = match pk.as_str() {
                        "size" => pv.as_str().is_some_and(|s| PAPER.iter().any(|p| p.0 == s)),
                        "landscape" | "header" | "footer" => pv.is_boolean(),
                        "margins" => pv.as_array().is_some_and(|m| m.len() == 4 && m.iter().all(|x| x.as_f64().is_some_and(|x| x.is_finite()))),
                        _ => return Err(format!("unknown setting pageSetup.{pk}")),
                    };
                    if !ok {
                        return Err(format!("bad value for pageSetup.{pk}"));
                    }
                }
                out.push(("pageSetup", v.clone()));
            }
            "raw" => {
                let r = v.as_object().ok_or("raw must be an object")?;
                let mut m = Map::new();
                for (rk, rv) in r {
                    if !matches!(rk.as_str(), "lineNumbers" | "wordWrap") {
                        return Err(format!("unknown setting raw.{rk}"));
                    }
                    m.insert(rk.clone(), json!(rv.as_bool().ok_or("must be true or false")?));
                }
                out.push(("raw", Value::Object(m)));
            }
            _ => return Err(format!("unknown setting {k}")),
        }
    }
    Ok(out)
}

pub fn tauri_theme(theme: &str) -> Option<tauri::Theme> {
    match theme {
        "light" => Some(tauri::Theme::Light),
        "dark" => Some(tauri::Theme::Dark),
        _ => None,
    }
}

/// Theme and zoom for one window (at creation and after a change).
pub fn apply_to(window: &WebviewWindow, ui: &Value) {
    let _ = window.set_theme(tauri_theme(ui["theme"].as_str().unwrap_or("system")));
    let _ = window.set_zoom(ui["zoom"].as_f64().unwrap_or(1.0));
}

#[tauri::command]
pub fn settings_set(app: AppHandle, patch: Value) -> CmdResult<Value> {
    let values = validate(&patch)?;
    let state = app.state::<AppState>();
    let ui = {
        let mut s = state.settings.lock().map_err(|_| CmdError::internal("settings poisoned"))?;
        // One write of the file for the whole patch (the Settings dialog's OK).
        let mut out = Vec::new();
        for (k, v) in values {
            if k == "pageSetup" {
                let mut page = page_setup(s.get("pageSetup")).as_object().cloned().unwrap_or_default();
                page.extend(v.as_object().cloned().unwrap_or_default());
                out.push(("pageSetup".to_string(), page_setup(Some(&Value::Object(page)))));
            } else if k == "raw" {
                let mut raw = s.get("raw").and_then(Value::as_object).cloned().unwrap_or_default();
                raw.extend(v.as_object().cloned().unwrap_or_default());
                out.push(("raw".to_string(), Value::Object(raw)));
            } else {
                out.push((k.to_string(), v));
            }
        }
        s.set_many(out);
        ui_settings(&s)
    };
    for label in app.state::<Sessions>().labels() {
        if let Some(w) = app.get_webview_window(&label) {
            apply_to(&w, &ui);
            let _ = app.emit_to(EventTarget::webview_window(&label), "settings-changed", json!({"settings": ui}));
        }
    }
    Ok(json!({"settings": ui}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_patch_is_checked_and_the_zoom_clamped() {
        let v = validate(&json!({"theme": "dark", "zoom": 9.0, "raw": {"wordWrap": false}})).unwrap();
        assert!(v.contains(&("theme", json!("dark"))));
        assert!(v.contains(&("zoom", json!(4.0))));
        assert!(v.contains(&("raw", json!({"wordWrap": false}))));
        assert_eq!(validate(&json!({"zoom": 0.1})).unwrap(), vec![("zoom", json!(0.5))]);
        // (The order of a JSON object's keys depends on serde_json's features in the build.)
        let mut v = validate(&json!({"imagesFolder": "assets\\img", "convertTyping": false, "alwaysLoadRemote": true})).unwrap();
        v.sort_by_key(|(k, _)| *k);
        assert_eq!(v, vec![("alwaysLoadRemote", json!(true)), ("convertTyping", json!(false)), ("imagesFolder", json!("assets/img"))]);
        for bad in [json!({"theme": "blue"}), json!({"recent": []}), json!({"raw": {"x": true}}), json!({"showToolbar": 1}), json!([]), json!({"imagesFolder": "..\\x"}), json!({"imagesFolder": "C:\\x"}), json!({"imagesFolder": 3}), json!({"alwaysLoadRemote": "yes"})] {
            assert!(validate(&bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn defaults_and_stored_values() {
        // V-2 (v0.16, CR-011): the raw view's line numbers are on unless the file says otherwise.
        for (stored, numbers, wrap) in [
            (json!({}), true, true),
            (json!({"raw": {}}), true, true),
            (json!({"raw": {"wordWrap": false}}), true, false),
            (json!({"raw": {"lineNumbers": false}}), false, true),
            (json!({"raw": {"lineNumbers": true, "wordWrap": false}}), true, false),
            (json!({"raw": {"lineNumbers": "no"}}), true, true),
            (json!({"raw": 3}), true, true),
        ] {
            let mut s = Settings::load(None);
            for (k, v) in stored.as_object().unwrap() {
                s.set(k, v.clone());
            }
            assert_eq!(ui_settings(&s)["raw"], json!({"lineNumbers": numbers, "wordWrap": wrap}), "{stored}");
        }
        let s = Settings::load(None);
        let page = json!({"size": default_paper(), "landscape": false, "margins": [20.0, 20.0, 20.0, 20.0], "header": false, "footer": true});
        assert_eq!(ui_settings(&s), json!({"theme": "system", "zoom": 1.0, "showToolbar": true, "showStatusBar": true, "raw": {"lineNumbers": true, "wordWrap": true}, "convertTyping": true, "imagesFolder": "images", "alwaysLoadRemote": false, "pageSetup": page}));
    }

    #[test]
    fn page_setup_is_checked_and_clamped() {
        assert!(validate(&json!({"pageSetup": {"size": "a4", "landscape": true, "margins": [10, 10, 10, 10], "header": true}})).is_ok());
        for bad in [json!({"pageSetup": {"size": "a3"}}), json!({"pageSetup": {"margins": [1, 2]}}), json!({"pageSetup": {"x": 1}}), json!({"pageSetup": {"header": "on"}}), json!({"pageSetup": 3})] {
            assert!(validate(&bad).is_err(), "{bad}");
        }
        let p = page_setup(Some(&json!({"size": "letter", "margins": [-5, 100, 12.34, 0]})));
        assert_eq!(p["size"], "letter");
        assert_eq!(p["margins"], json!([0.0, 60.0, 12.3, 0.0]));
    }
}
