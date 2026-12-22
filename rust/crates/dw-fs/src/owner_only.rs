use std::ffi::c_void;
use std::fs::File;
use std::io;
use std::mem::{MaybeUninit, size_of, size_of_val};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::{Component, Path, PathBuf, Prefix};
use std::ptr::null_mut;

use windows_sys::Win32::Foundation::{BOOL, GENERIC_WRITE, INVALID_HANDLE_VALUE, LocalFree};
use windows_sys::Win32::Security::Authorization::{GetSecurityInfo, SE_FILE_OBJECT};
use windows_sys::Win32::Security::{
    ACCESS_ALLOWED_ACE, ACL, ACL_REVISION, AddAccessAllowedAce, CreateWellKnownSid,
    DACL_SECURITY_INFORMATION, EqualSid, GetAce, GetSecurityDescriptorControl, GetTokenInformation,
    INHERITED_ACE, InitializeAcl, InitializeSecurityDescriptor, OWNER_SECURITY_INFORMATION, PSID,
    SE_DACL_PROTECTED, SECURITY_ATTRIBUTES, SECURITY_DESCRIPTOR, SECURITY_MAX_SID_SIZE,
    SetSecurityDescriptorControl, SetSecurityDescriptorDacl, SetSecurityDescriptorOwner,
    TOKEN_QUERY, TOKEN_USER, TokenUser, WELL_KNOWN_SID_TYPE, WinBuiltinAdministratorsSid,
    WinLocalSystemSid,
};
use windows_sys::Win32::Storage::FileSystem::{
    CREATE_NEW, CreateFileW, FILE_ALL_ACCESS, FILE_ATTRIBUTE_NORMAL,
};
use windows_sys::Win32::System::SystemServices::{
    ACCESS_ALLOWED_ACE_TYPE, SECURITY_DESCRIPTOR_REVISION,
};
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

fn checked(ok: BOOL) -> io::Result<()> {
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

fn with_user_sid<T>(f: impl FnOnce(PSID) -> io::Result<T>) -> io::Result<T> {
    let mut token = null_mut();
    // SAFETY: The output is writable and the returned token is owned by this call.
    unsafe {
        checked(OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_QUERY,
            &mut token,
        ))?
    };
    let token = unsafe { OwnedHandle::from_raw_handle(token) };
    const USER_BYTES: usize = size_of::<TOKEN_USER>() + SECURITY_MAX_SID_SIZE as usize;
    let mut user = [0usize; USER_BYTES.div_ceil(size_of::<usize>())];
    let mut written = 0;
    // SAFETY: The aligned buffer is large enough for TOKEN_USER and its SID.
    // The SID points into this buffer, which lives through the callback.
    unsafe {
        checked(GetTokenInformation(
            token.as_raw_handle(),
            TokenUser,
            user.as_mut_ptr().cast(),
            size_of_val(&user) as u32,
            &mut written,
        ))?;
        f((*user.as_ptr().cast::<TOKEN_USER>()).User.Sid)
    }
}

/// A SID of its own, where an ACL can point to it.
struct Sid([u32; (SECURITY_MAX_SID_SIZE as usize).div_ceil(size_of::<u32>())]);

impl Sid {
    fn well_known(kind: WELL_KNOWN_SID_TYPE) -> io::Result<Self> {
        let mut sid = Sid([0; (SECURITY_MAX_SID_SIZE as usize).div_ceil(size_of::<u32>())]);
        let mut len = size_of_val(&sid.0) as u32;
        // SAFETY: The aligned buffer holds any SID, and its length is passed along.
        unsafe {
            checked(CreateWellKnownSid(
                kind,
                null_mut(),
                sid.0.as_mut_ptr().cast(),
                &mut len,
            ))?
        };
        Ok(sid)
    }

    fn as_psid(&self) -> PSID {
        self.0.as_ptr().cast_mut().cast()
    }
}

/// Whether a file at `path` gets an access list of its own ([`create_private`]). Not in a user's profile,
/// the running user's or another's: its folder keeps other accounts out already, and a list naming the
/// running account would keep out the one it belongs to. Not on a network share: the server knows other
/// accounts than this computer, and the share has its own permissions.
pub(super) fn needs_own_access(path: &Path) -> bool {
    let real = |p: &Path| std::fs::canonicalize(p).ok();
    let known = |name| std::env::var_os(name).and_then(|p| real(Path::new(&p)));
    let Some(parent) = path.parent().and_then(real) else {
        return true;
    };
    if let Some(Component::Prefix(prefix)) = parent.components().next()
        && matches!(prefix.kind(), Prefix::UNC(..) | Prefix::VerbatimUNC(..))
    {
        return false;
    }
    let profiles = known("USERPROFILE").and_then(|p| p.parent().map(Path::to_owned));
    let in_a_profile = profiles.is_some_and(|profiles| {
        parent
            .strip_prefix(&profiles)
            .is_ok_and(|below| below.components().next().is_some())
    });
    let public = known("PUBLIC").is_some_and(|public| parent.starts_with(public));
    !in_a_profile || public
}

/// A new file the user alone may open; none is left where the volume does not keep that.
pub(super) fn create(path: &Path) -> io::Result<File> {
    with_user_sid(|user| {
        let (file, part) = create_for(path, user, &[user])?;
        if let Err(error) = verify(&file, user, &[user]) {
            drop(file);
            let _ = std::fs::remove_file(part);
            return Err(error);
        }
        Ok(file)
    })
}

/// A new file with a profile folder's access: the user, the system and the administrators, who may
/// have to rescue it from an old disk. Kept where the volume does not keep that.
pub(super) fn create_private(path: &Path) -> io::Result<File> {
    let system = Sid::well_known(WinLocalSystemSid)?;
    let administrators = Sid::well_known(WinBuiltinAdministratorsSid)?;
    with_user_sid(|user| {
        let trusted = [user, system.as_psid(), administrators.as_psid()];
        let (file, _) = create_for(path, user, &trusted)?;
        if let Err(error) = verify(&file, user, &trusted) {
            tracing::warn!(%error, "this folder does not keep a file's own permissions");
        }
        Ok(file)
    })
}

/// Creates `path` for `owner`, with full access for each of `trusted` (at most three) and nobody else.
/// The volume may ignore that ([`verify`]). Also returns the file's full path.
fn create_for(path: &Path, owner: PSID, trusted: &[PSID]) -> io::Result<(File, PathBuf)> {
    let name = path
        .file_name()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "no file name"))?;
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let part = std::fs::canonicalize(parent)?.join(name);
    let mut wide: Vec<_> = part.as_os_str().encode_wide().collect();
    if wide.contains(&0) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "NUL in file name",
        ));
    }
    wide.push(0);

    const ACE_BYTES: usize =
        size_of::<ACCESS_ALLOWED_ACE>() - size_of::<u32>() + SECURITY_MAX_SID_SIZE as usize;
    const ACL_BYTES: usize = size_of::<ACL>() + 3 * ACE_BYTES;
    let mut acl = [0u32; ACL_BYTES.div_ceil(size_of::<u32>())];
    let acl_len = size_of_val(&acl) as u32;
    let acl = acl.as_mut_ptr().cast();
    let mut descriptor = MaybeUninit::<SECURITY_DESCRIPTOR>::uninit();
    let descriptor = descriptor.as_mut_ptr().cast::<c_void>();
    // SAFETY: The ACL, SID and descriptor live until CreateFileW returns.
    // Each initialization is checked before passing the object on.
    let file = unsafe {
        checked(InitializeAcl(acl, acl_len, ACL_REVISION))?;
        for sid in trusted {
            checked(AddAccessAllowedAce(
                acl,
                ACL_REVISION,
                FILE_ALL_ACCESS,
                *sid,
            ))?;
        }
        checked(InitializeSecurityDescriptor(
            descriptor,
            SECURITY_DESCRIPTOR_REVISION,
        ))?;
        checked(SetSecurityDescriptorOwner(descriptor, owner, 0))?;
        checked(SetSecurityDescriptorDacl(descriptor, 1, acl, 0))?;
        checked(SetSecurityDescriptorControl(
            descriptor,
            SE_DACL_PROTECTED,
            SE_DACL_PROTECTED,
        ))?;
        let attributes = SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor,
            bInheritHandle: 0,
        };
        let file = CreateFileW(
            wide.as_ptr(),
            GENERIC_WRITE,
            0,
            &attributes,
            CREATE_NEW,
            FILE_ATTRIBUTE_NORMAL,
            null_mut(),
        );
        if file == INVALID_HANDLE_VALUE {
            return Err(io::Error::last_os_error());
        }
        File::from_raw_handle(file)
    };
    Ok((file, part))
}

struct LocalDescriptor(*mut c_void);

impl Drop for LocalDescriptor {
    fn drop(&mut self) {
        // SAFETY: GetSecurityInfo returns a LocalAlloc allocation, or NULL.
        unsafe { LocalFree(self.0) };
    }
}

/// Whether `file` belongs to `user` and has the access list [`create_for`] gave it.
fn verify(file: &File, user: PSID, trusted: &[PSID]) -> io::Result<()> {
    let denied = || {
        io::Error::new(
            io::ErrorKind::PermissionDenied,
            "the destination did not retain the owner-only file permissions",
        )
    };
    let (mut owner, mut dacl) = (null_mut(), null_mut());
    let mut descriptor = LocalDescriptor(null_mut());
    // SAFETY: The handle and token SID are live. The output descriptor owns
    // the returned SID and ACL and stays live until all checks have finished.
    unsafe {
        let status = GetSecurityInfo(
            file.as_raw_handle(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION | OWNER_SECURITY_INFORMATION,
            &mut owner,
            null_mut(),
            &mut dacl,
            null_mut(),
            &mut descriptor.0,
        );
        if status != 0 {
            return Err(io::Error::from_raw_os_error(status as i32));
        }
        if descriptor.0.is_null() || owner.is_null() || dacl.is_null() {
            return Err(denied());
        }
        let (mut control, mut revision) = (0, 0);
        checked(GetSecurityDescriptorControl(
            descriptor.0,
            &mut control,
            &mut revision,
        ))?;
        if control & SE_DACL_PROTECTED == 0
            || EqualSid(owner, user) == 0
            || usize::from((*dacl).AceCount) != trusted.len()
        {
            return Err(denied());
        }
        for (index, sid) in (0u32..).zip(trusted) {
            let mut ace = null_mut();
            checked(GetAce(dacl, index, &mut ace))?;
            let ace = ace.cast::<ACCESS_ALLOWED_ACE>();
            if u32::from((*ace).Header.AceType) != ACCESS_ALLOWED_ACE_TYPE
                || u32::from((*ace).Header.AceFlags) & INHERITED_ACE != 0
                || (*ace).Mask != FILE_ALL_ACCESS
                || EqualSid((&raw mut (*ace).SidStart).cast(), *sid) == 0
            {
                return Err(denied());
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    /// Outside the profile the user, the system and the administrators may open it, nobody else.
    #[test]
    fn a_private_file_has_a_profile_folders_access() {
        let dir = dw_testutil::private_tempdir();
        let path = dir.path().join("vault.dwv.tmp");
        let mut file = create_private(&path).unwrap();
        file.write_all(b"fixture").unwrap();
        file.sync_all().unwrap();
        drop(file);
        let system = Sid::well_known(WinLocalSystemSid).unwrap();
        let administrators = Sid::well_known(WinBuiltinAdministratorsSid).unwrap();
        let file = File::open(&path).unwrap();
        with_user_sid(|user| {
            let trusted = [user, system.as_psid(), administrators.as_psid()];
            verify(&file, user, &trusted)?;
            verify(&file, user, &[user]).expect_err("the strict list is another");
            Ok(())
        })
        .unwrap();
        let taken = create_private(&path).unwrap_err();
        assert_eq!(taken.kind(), io::ErrorKind::AlreadyExists);
    }

    #[test]
    fn profiles_and_shares_keep_their_own_access() {
        let profile = PathBuf::from(std::env::var_os("USERPROFILE").expect("a profile"));
        assert!(!needs_own_access(&profile.join("file")));
        let profiles = profile.parent().expect("the folder of the profiles");
        assert!(needs_own_access(&profiles.join("file")));
        let public = PathBuf::from(std::env::var_os("PUBLIC").expect("the public folder"));
        assert!(needs_own_access(&public.join("file")));
        let windows = PathBuf::from(std::env::var_os("SystemRoot").expect("a system folder"));
        assert!(needs_own_access(&windows.join("file")));
    }

    #[test]
    fn renamed_export_has_only_the_users_explicit_access() {
        let dir = dw_testutil::private_tempdir();
        let part = dir.path().join("export.part");
        let output = dir.path().join("export.dat");
        let mut file = crate::create_new_owner_only(&part).unwrap();
        file.write_all(b"fixture").unwrap();
        file.sync_all().unwrap();
        drop(file);
        std::fs::rename(part, &output).unwrap();
        let file = File::open(output).unwrap();
        with_user_sid(|user| verify(&file, user, &[user])).unwrap();
    }
}
