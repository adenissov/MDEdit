// Tauri's build step, and the style sheets of HTML exports (ARCHITECTURE §10.2): KaTeX's style sheet
// with its WOFF2 fonts embedded as `data:` URLs (the other font formats dropped), so an exported file
// with formulas needs nothing beside it.

use std::path::Path;
use std::process::Command;

#[path = "src/buildid.rs"]
mod buildid;

fn base64(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(T[((n >> (18 - 6 * i)) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

fn katex_css() {
    let dist = Path::new("../ui/node_modules/katex/dist");
    let css_path = dist.join("katex.min.css");
    println!("cargo:rerun-if-changed={}", css_path.display());
    let out = Path::new(&std::env::var("OUT_DIR").expect("OUT_DIR")).join("katex-embedded.css");
    let Ok(css) = std::fs::read_to_string(&css_path) else {
        // Without the frontend's packages (a core-only checkout) exports have no formula fonts.
        std::fs::write(&out, "").expect("OUT_DIR is writable");
        return;
    };
    let mut result = String::with_capacity(css.len() + 400_000);
    let mut rest = css.as_str();
    // Each `src:url(fonts/X.woff2) format("woff2"),url(…woff) …,url(…ttf) …` becomes one data URL.
    while let Some(i) = rest.find("src:url(fonts/") {
        result.push_str(&rest[..i]);
        let after = &rest[i + "src:url(fonts/".len()..];
        let name_end = after.find(')').expect("a closing parenthesis");
        let name = &after[..name_end];
        let decl_end = after.find(['}', ';']).unwrap_or(after.len());
        let font = dist.join("fonts").join(name);
        println!("cargo:rerun-if-changed={}", font.display());
        let bytes = std::fs::read(&font).expect("a KaTeX font");
        result.push_str(&format!("src:url(data:font/woff2;base64,{}) format(\"woff2\")", base64(&bytes)));
        rest = &after[decl_end..];
    }
    result.push_str(rest);
    std::fs::write(&out, result).expect("OUT_DIR is writable");
}

/// DLL search hardening of the executable (whole-codebase review VA-2; see
/// `mdedit-platform/src/windows/dll.rs`): imports are resolved from System32 only, and the static
/// imports that are not KnownDLLs are delay-loaded, so none loads from the executable's folder.
fn dll_hardening() {
    let windows_msvc = std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") && std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc");
    if !windows_msvc {
        return;
    }
    // LOAD_LIBRARY_SEARCH_SYSTEM32.
    println!("cargo:rustc-link-arg-bin=mdedit=/DEPENDENTLOADFLAG:0x800");
    for dll in ["bcrypt.dll", "bcryptprimitives.dll", "dwmapi.dll"] {
        println!("cargo:rustc-link-arg-bin=mdedit=/DELAYLOAD:{dll}");
    }
    println!("cargo:rustc-link-arg-bin=mdedit=delayimp.lib");
    // A reproducible link (UI-9; review of M11, 2): the COFF and debug-directory time stamps hold a
    // hash of the image instead of the link time, and a REPRO debug entry says so.
    println!("cargo:rustc-link-arg-bin=mdedit=/Brepro");
}

/// The commit ID shown in Help > About (UI-9, CR-001), as `MDEDIT_COMMIT` for `env!`. The build
/// scripts (`ui/scripts/tauri.mjs`) work it out and hand it in; a plain `cargo build` asks git here.
/// `+` when the files of `mdedit/` differ from the commit; `unknown` without git. Only the label is
/// passed on: nothing else of the build computer.
fn commit_id() {
    println!("cargo:rerun-if-env-changed=MDEDIT_COMMIT");
    let given = std::env::var("MDEDIT_COMMIT").ok().filter(|v| buildid::valid(v));
    let id = given.unwrap_or_else(|| {
        // A plain cargo build is rebuilt when the commit or the index changes.
        for f in ["../../.git/HEAD", "../../.git/index"] {
            if Path::new(f).exists() {
                println!("cargo:rerun-if-changed={f}");
            }
        }
        let git = |args: &[&str]| Command::new("git").args(args).current_dir("..").output().ok().filter(|o| o.status.success()).map(|o| String::from_utf8_lossy(&o.stdout).into_owned());
        let hash = git(&["rev-parse", "--short=7", "HEAD"]);
        let dirty = git(&["status", "--porcelain", "--", "."]).is_some_and(|s| !s.trim().is_empty());
        buildid::label(hash.as_deref(), dirty)
    });
    println!("cargo:rustc-env=MDEDIT_COMMIT={id}");
}

fn main() {
    // The rerun-if-changed lines above stop Cargo's default "rerun on any change", so name the
    // inputs tauri_build embeds: without these, a new icon or config is not compiled in.
    println!("cargo:rerun-if-changed=icons");
    println!("cargo:rerun-if-changed=tauri.conf.json");
    commit_id();
    katex_css();
    dll_hardening();
    tauri_build::build()
}
