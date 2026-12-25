//! A folder held open: its files are listed, read and removed in the folder
//! that was opened, whatever is at its path by then.

use std::fs::File;
use std::io;
use std::path::Path;

/// What an entry of a [`HeldDir`] is; a link is `Other`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EntryKind {
    File,
    Dir,
    Other,
}

/// A folder held open. Links on the way to it are followed as it is opened,
/// none in it are. Unix works through its descriptor. Windows has only paths:
/// each use fails once another folder is at this one's. It moves no folder
/// that is held open: drop it first.
#[derive(Debug)]
pub struct HeldDir(imp::Dir);

impl HeldDir {
    pub fn open(path: &Path) -> io::Result<Self> {
        imp::open(path).map(Self)
    }

    /// The names of its entries, but for those that are no UTF-8.
    pub fn names(&self) -> io::Result<Vec<String>> {
        imp::names(&self.0)
    }

    /// What `name` is, and its size.
    pub fn entry(&self, name: &str) -> io::Result<(EntryKind, u64)> {
        imp::entry(&self.0, name)
    }

    /// As [`crate::open_regular_read`], the file `name` in it.
    pub fn open_regular(&self, name: &str) -> io::Result<File> {
        imp::open_regular(&self.0, name)
    }

    /// Removes the entry `name`, which is no folder: of a link, the link.
    pub fn remove(&self, name: &str) -> io::Result<()> {
        imp::remove(&self.0, name)
    }

    /// Whether `other` is the same folder.
    pub fn same(&self, other: &Self) -> io::Result<bool> {
        Ok(imp::id(&self.0)? == imp::id(&other.0)?)
    }
}

#[cfg(unix)]
mod imp {
    use std::fs::File;
    use std::io;
    use std::os::unix::fs::MetadataExt;
    use std::path::Path;

    use rustix::fs::{AtFlags, FileType, Mode, OFlags};
    use rustix::io::Errno;

    use super::EntryKind;

    pub(super) type Dir = File;

    const FLAGS: OFlags = OFlags::RDONLY
        .union(OFlags::DIRECTORY)
        .union(OFlags::CLOEXEC);

    pub(super) fn open(path: &Path) -> io::Result<Dir> {
        Ok(rustix::fs::open(path, FLAGS, Mode::empty())?.into())
    }

    pub(super) fn names(dir: &Dir) -> io::Result<Vec<String>> {
        let entries = rustix::fs::openat(dir, ".", FLAGS, Mode::empty())?;
        let mut names = Vec::new();
        for entry in rustix::fs::Dir::read_from(entries)? {
            let entry = entry?;
            match entry.file_name().to_str() {
                Ok("." | "..") | Err(_) => {}
                Ok(name) => names.push(name.to_owned()),
            }
        }
        Ok(names)
    }

    pub(super) fn entry(dir: &Dir, name: &str) -> io::Result<(EntryKind, u64)> {
        let stat = rustix::fs::statat(dir, name, AtFlags::SYMLINK_NOFOLLOW)?;
        let kind = match FileType::from_raw_mode(stat.st_mode) {
            FileType::RegularFile => EntryKind::File,
            FileType::Directory => EntryKind::Dir,
            _ => EntryKind::Other,
        };
        Ok((kind, u64::try_from(stat.st_size).unwrap_or(0)))
    }

    pub(super) fn open_regular(dir: &Dir, name: &str) -> io::Result<File> {
        let refused = |what| io::Error::new(io::ErrorKind::PermissionDenied, what);
        let flags =
            OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NOCTTY | OFlags::NONBLOCK | OFlags::CLOEXEC;
        let file: File = match rustix::fs::openat(dir, name, flags, Mode::empty()) {
            Err(Errno::LOOP) => return Err(refused("is a symbolic link")),
            file => file?.into(),
        };
        if !file.metadata()?.is_file() {
            return Err(refused("is not a regular file"));
        }
        Ok(file)
    }

    pub(super) fn remove(dir: &Dir, name: &str) -> io::Result<()> {
        Ok(rustix::fs::unlinkat(dir, name, AtFlags::empty())?)
    }

    pub(super) fn id(dir: &Dir) -> io::Result<(u64, u64)> {
        let meta = dir.metadata()?;
        Ok((meta.dev(), meta.ino()))
    }
}

#[cfg(windows)]
mod imp {
    use std::fs::File;
    use std::io;
    use std::os::windows::fs::OpenOptionsExt;
    use std::os::windows::io::AsRawHandle;
    use std::path::{Path, PathBuf};

    use windows_sys::Win32::Storage::FileSystem::{
        BY_HANDLE_FILE_INFORMATION, FILE_FLAG_BACKUP_SEMANTICS, FILE_SHARE_READ, FILE_SHARE_WRITE,
        GetFileInformationByHandle,
    };

    use super::EntryKind;

    /// The path is without links, where the drive can tell; the handle does
    /// not share deletion, which keeps the folder at it.
    #[derive(Debug)]
    pub(super) struct Dir {
        path: PathBuf,
        held: File,
    }

    pub(super) fn open(path: &Path) -> io::Result<Dir> {
        let path = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
        let held = open_folder(&path)?;
        Ok(Dir { path, held })
    }

    fn open_folder(path: &Path) -> io::Result<File> {
        let held = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
            .open(path)?;
        match held.metadata()?.is_dir() {
            true => Ok(held),
            false => Err(io::ErrorKind::NotADirectory.into()),
        }
    }

    /// The folder's path, if that is still where it is.
    fn path(dir: &Dir) -> io::Result<&Path> {
        if id_of(&open_folder(&dir.path)?)? != id(dir)? {
            return Err(io::Error::other("another folder is there by now"));
        }
        Ok(&dir.path)
    }

    pub(super) fn names(dir: &Dir) -> io::Result<Vec<String>> {
        let mut names = Vec::new();
        for entry in std::fs::read_dir(path(dir)?)? {
            names.extend(entry?.file_name().into_string().ok());
        }
        Ok(names)
    }

    pub(super) fn entry(dir: &Dir, name: &str) -> io::Result<(EntryKind, u64)> {
        let meta = path(dir)?.join(name).symlink_metadata()?;
        let kind = match meta.file_type() {
            kind if kind.is_file() => EntryKind::File,
            kind if kind.is_dir() => EntryKind::Dir,
            _ => EntryKind::Other,
        };
        Ok((kind, meta.len()))
    }

    pub(super) fn open_regular(dir: &Dir, name: &str) -> io::Result<File> {
        crate::open_regular_read(&path(dir)?.join(name))
    }

    pub(super) fn remove(dir: &Dir, name: &str) -> io::Result<()> {
        std::fs::remove_file(path(dir)?.join(name))
    }

    pub(super) fn id(dir: &Dir) -> io::Result<(u32, u32, u32)> {
        id_of(&dir.held)
    }

    fn id_of(folder: &File) -> io::Result<(u32, u32, u32)> {
        // SAFETY: a struct of integers.
        let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
        // SAFETY: the handle is open, and `info` is a valid place to write.
        if unsafe { GetFileInformationByHandle(folder.as_raw_handle(), &mut info) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok((
            info.dwVolumeSerialNumber,
            info.nFileIndexHigh,
            info.nFileIndexLow,
        ))
    }
}

#[cfg(test)]
mod tests {
    use std::io::Read;

    use dw_testutil::private_tempdir;

    use super::*;

    #[test]
    fn a_held_folder_lists_reads_and_removes_its_files() {
        let dir = private_tempdir();
        let (folder, other) = (dir.path().join("a"), dir.path().join("b"));
        std::fs::create_dir_all(folder.join("folder")).unwrap();
        std::fs::create_dir(&other).unwrap();
        std::fs::write(folder.join("file"), b"abc").unwrap();
        let held = HeldDir::open(&folder).unwrap();

        let mut names = held.names().unwrap();
        names.sort();
        assert_eq!(names, ["file", "folder"]);
        assert_eq!(held.entry("file").unwrap(), (EntryKind::File, 3));
        assert_eq!(held.entry("folder").unwrap().0, EntryKind::Dir);
        let mut text = String::new();
        let mut file = held.open_regular("file").unwrap();
        file.read_to_string(&mut text).unwrap();
        assert_eq!(text, "abc");
        drop(file);
        held.open_regular("folder").unwrap_err();
        held.remove("folder").unwrap_err();
        held.remove("file").unwrap();
        assert_eq!(held.names().unwrap(), ["folder"]);
        assert!(held.same(&HeldDir::open(&folder).unwrap()).unwrap());
        assert!(!held.same(&HeldDir::open(&other).unwrap()).unwrap());
        let gone = held.remove("file").unwrap_err();
        assert_eq!(gone.kind(), io::ErrorKind::NotFound);
        let missing = HeldDir::open(&dir.path().join("c")).unwrap_err();
        assert_eq!(missing.kind(), io::ErrorKind::NotFound);
    }

    /// Another folder at its path loses nothing: the system keeps the held
    /// one there, or its file goes all the same, or that is an error.
    #[test]
    fn a_folder_put_in_the_place_of_a_held_one_loses_nothing() {
        let dir = private_tempdir();
        let at = |name: &str| dir.path().join(name);
        for name in ["a", "b"] {
            std::fs::create_dir(at(name)).unwrap();
            std::fs::write(at(name).join("file"), name).unwrap();
        }
        let held = HeldDir::open(&at("a")).unwrap();
        let replaced = std::fs::rename(at("a"), at("moved"))
            .and_then(|()| std::fs::rename(at("b"), at("a")))
            .is_ok();
        let removed = held.remove("file").is_ok();
        let other = if replaced { "a" } else { "b" };
        assert_eq!(std::fs::read(at(other).join("file")).unwrap(), b"b");
        assert!(removed || replaced);
        drop(held);
        let held = if replaced { "moved" } else { "a" };
        std::fs::rename(at(held), at("c")).unwrap();
    }

    /// The link to a held folder, and the folder's own name, can lead
    /// elsewhere by the time a file goes.
    #[cfg(unix)]
    #[test]
    fn a_held_folder_stays_the_one_that_was_opened() {
        use std::os::unix::fs::symlink;
        let dir = private_tempdir();
        let at = |name: &str| dir.path().join(name);
        for name in ["a", "b"] {
            std::fs::create_dir(at(name)).unwrap();
            std::fs::write(at(name).join("file"), name).unwrap();
        }
        symlink(at("a"), at("link")).unwrap();
        symlink(at("b").join("file"), at("a").join("other")).unwrap();
        let held = HeldDir::open(&at("link")).unwrap();
        std::fs::remove_file(at("link")).unwrap();
        symlink(at("b"), at("link")).unwrap();
        std::fs::rename(at("a"), at("moved")).unwrap();
        std::fs::rename(at("b"), at("a")).unwrap();
        symlink(at("a"), at("b")).unwrap();

        assert!(!held.same(&HeldDir::open(&at("link")).unwrap()).unwrap());
        assert_eq!(held.entry("other").unwrap().0, EntryKind::Other);
        let refused = held.open_regular("other").unwrap_err();
        assert_eq!(refused.kind(), io::ErrorKind::PermissionDenied);
        held.remove("other").unwrap();
        held.remove("file").unwrap();
        assert_eq!(std::fs::read(at("a").join("file")).unwrap(), b"b");
        assert!(!at("moved").join("file").exists());
    }
}
