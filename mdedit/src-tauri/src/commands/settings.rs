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
        "raw": {"lineNumbers": flag(raw.get("lineNumbers"), false), "wordWrap": flag(raw.get("wordWrap"), true)},
        "convertTyping": flag(s.get("convertTyping"), true),
        "imagesFolder": s.get("imagesFolder").and_then(Value::as_str).and_then(crate::images::valid_images_folder).unwrap_or_else(|| "images".into()),
        "alwaysLoadRemote": flag(s.get("alwaysLoadRemote"), false),
    })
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
            if k == "raw" {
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
        let s = Settings::load(None);
        assert_eq!(ui_settings(&s), json!({"theme": "system", "zoom": 1.0, "showToolbar": true, "showStatusBar": true, "raw": {"lineNumbers": false, "wordWrap": true}, "convertTyping": true, "imagesFolder": "images", "alwaysLoadRemote": false}));
    }
}
