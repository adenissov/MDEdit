//! Who owns a file (whole-codebase review VA-4): a leftover temporary of an interrupted save is
//! offered as the user's own only when the user's account owns it, so a file someone else put into
//! a shared or synced folder is never restored and saved as the user's text. The owner alone is not
//! enough (sync clients write files as the user's own account): the temporaries this computer wrote
//! are also recorded (`fs::Journal`, review R2-4).

use ::windows::Win32::Foundation::{CloseHandle, LocalFree, HANDLE, HLOCAL};
use ::windows::Win32::Security::Authorization::{GetNamedSecurityInfoW, GetSecurityInfo, SE_FILE_OBJECT};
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

/// Whether the owner `sid` (with its descriptor `sd`, freed here) is this process's user or default
/// owner; `err` is the lookup's result.
unsafe fn is_mine(err: u32, sid: PSID, sd: PSECURITY_DESCRIPTOR) -> bool {
    let mine = err == 0
        && !sid.is_invalid()
        && token_sids().is_some_and(|(user, owner)| unsafe {
            let user_sid = (*(user.as_ptr() as *const TOKEN_USER)).User.Sid;
            let owner_sid = (*(owner.as_ptr() as *const TOKEN_OWNER)).Owner;
            EqualSid(sid, user_sid).is_ok() || EqualSid(sid, owner_sid).is_ok()
        });
    if !sd.0.is_null() {
        let _ = unsafe { LocalFree(Some(HLOCAL(sd.0))) };
    }
    mine
}

/// Whether `path` is owned by the account this process runs as (its user, or its default owner).
/// `false` when the owner cannot be read (a file system without owners, no access).
pub fn owned_by_current_user(path: &std::path::Path) -> bool {
    let wide: Vec<u16> = path.as_os_str().to_string_lossy().encode_utf16().chain(Some(0)).collect();
    unsafe {
        let mut sid = PSID::default();
        let mut sd = PSECURITY_DESCRIPTOR::default();
        let err = GetNamedSecurityInfoW(::windows::core::PCWSTR(wide.as_ptr()), SE_FILE_OBJECT, OWNER_SECURITY_INFORMATION, Some(&mut sid), None, None, None, &mut sd);
        is_mine(err.0, sid, sd)
    }
}

/// `owned_by_current_user` for an open file: the owner of exactly the file this handle reads
/// (review R2-4: checked and read through one handle, so it cannot be swapped in between). The
/// handle needs `READ_CONTROL` (part of `GENERIC_READ`).
pub fn file_owned_by_current_user(file: &std::fs::File) -> bool {
    use std::os::windows::io::AsRawHandle;
    unsafe {
        let mut sid = PSID::default();
        let mut sd = PSECURITY_DESCRIPTOR::default();
        let err = GetSecurityInfo(HANDLE(file.as_raw_handle()), SE_FILE_OBJECT, OWNER_SECURITY_INFORMATION, Some(&mut sid), None, None, None, Some(&mut sd));
        is_mine(err.0, sid, sd)
    }
}

/// Whether the volume `path` is on keeps owners and ACLs (`FILE_PERSISTENT_ACLS`: NTFS, ReFS; not
/// FAT or exFAT), asked of a handle to the file (review R3-3). `true` when it cannot be told, so the
/// owner check is not skipped by mistake.
pub fn volume_keeps_owners(path: &std::path::Path) -> bool {
    use ::windows::Win32::Storage::FileSystem::GetVolumeInformationByHandleW;
    use std::os::windows::io::AsRawHandle;
    const FILE_PERSISTENT_ACLS: u32 = 0x8;
    let Ok(file) = std::fs::File::open(path) else { return true };
    let mut flags = 0u32;
    match unsafe { GetVolumeInformationByHandleW(HANDLE(file.as_raw_handle()), None, None, None, Some(&mut flags), None) } {
        Ok(()) => flags & FILE_PERSISTENT_ACLS != 0,
        Err(_) => true,
    }
}

#[cfg(test)]
mod tests {
    /// The temporary folder is on NTFS here: owners are kept.
    #[test]
    fn an_ntfs_volume_keeps_owners() {
        let p = std::env::temp_dir().join(format!("mdedit-volume-{}.txt", std::process::id()));
        std::fs::write(&p, b"x").unwrap();
        assert!(super::volume_keeps_owners(&p));
        let _ = std::fs::remove_file(&p);
        assert!(super::volume_keeps_owners(&p), "unknown: the owner check stays");
    }

    #[test]
    fn a_file_the_user_made_is_owned_by_the_user() {
        let p = std::env::temp_dir().join(format!("mdedit-owner-{}.txt", std::process::id()));
        std::fs::write(&p, b"x").unwrap();
        assert!(super::owned_by_current_user(&p));
        assert!(super::file_owned_by_current_user(&std::fs::File::open(&p).unwrap()));
        let _ = std::fs::remove_file(&p);
        assert!(!super::owned_by_current_user(&p), "a missing file is nobody's");
        // System32's files belong to TrustedInstaller, not to the user.
        let system = std::path::PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32").join("kernel32.dll");
        assert!(!super::owned_by_current_user(&system));
        assert!(!super::file_owned_by_current_user(&std::fs::File::open(&system).unwrap()));
    }
}
