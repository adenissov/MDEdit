//! Who owns a file (whole-codebase review VA-4): a leftover temporary of an interrupted save is
//! offered as the user's own only when the user's account owns it, so a file someone else put into
//! a shared or synced folder is never restored and saved as the user's text.

use ::windows::Win32::Foundation::{CloseHandle, LocalFree, HANDLE, HLOCAL};
use ::windows::Win32::Security::Authorization::{GetNamedSecurityInfoW, SE_FILE_OBJECT};
use ::windows::Win32::Security::{EqualSid, GetTokenInformation, TokenOwner, TokenUser, OWNER_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID, TOKEN_OWNER, TOKEN_QUERY, TOKEN_USER};
use ::windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

/// The token's user and default owner (an elevated administrator's files belong to the
/// Administrators group), as raw buffers holding `TOKEN_USER` / `TOKEN_OWNER`.
fn token_sids() -> Option<(Vec<u64>, Vec<u64>)> {
    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).ok()?;
        let query = |class| {
            let mut len = 0u32;
            let _ = GetTokenInformation(token, class, None, 0, &mut len);
            let mut buf = vec![0u64; (len as usize).div_ceil(8).max(1)];
            GetTokenInformation(token, class, Some(buf.as_mut_ptr().cast()), len, &mut len).ok().map(|_| buf)
        };
        let r = query(TokenUser).zip(query(TokenOwner));
        let _ = CloseHandle(token);
        r
    }
}

/// Whether `path` is owned by the account this process runs as (its user, or its default owner).
/// `false` when the owner cannot be read (a file system without owners, no access).
pub fn owned_by_current_user(path: &std::path::Path) -> bool {
    let Some((user, owner)) = token_sids() else { return false };
    let wide: Vec<u16> = path.as_os_str().to_string_lossy().encode_utf16().chain(Some(0)).collect();
    unsafe {
        let mut sid = PSID::default();
        let mut sd = PSECURITY_DESCRIPTOR::default();
        let err = GetNamedSecurityInfoW(::windows::core::PCWSTR(wide.as_ptr()), SE_FILE_OBJECT, OWNER_SECURITY_INFORMATION, Some(&mut sid), None, None, None, &mut sd);
        if err.0 != 0 || sid.is_invalid() {
            return false;
        }
        let user_sid = (*(user.as_ptr() as *const TOKEN_USER)).User.Sid;
        let owner_sid = (*(owner.as_ptr() as *const TOKEN_OWNER)).Owner;
        let mine = EqualSid(sid, user_sid).is_ok() || EqualSid(sid, owner_sid).is_ok();
        let _ = LocalFree(Some(HLOCAL(sd.0)));
        mine
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_file_the_user_made_is_owned_by_the_user() {
        let p = std::env::temp_dir().join(format!("mdedit-owner-{}.txt", std::process::id()));
        std::fs::write(&p, b"x").unwrap();
        assert!(super::owned_by_current_user(&p));
        let _ = std::fs::remove_file(&p);
        assert!(!super::owned_by_current_user(&p), "a missing file is nobody's");
        // System32's files belong to TrustedInstaller, not to the user.
        let system = std::path::PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32").join("kernel32.dll");
        assert!(!super::owned_by_current_user(&system));
    }
}
