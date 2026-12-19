//! Files the user picks in the OS's own dialogs (U-05 D2): a PSBT to load
//! or save (QT-077, QT-078), the address book's export (QT-095), and the
//! paths U-04's backups, exports and imports take. The dialog runs in the
//! shell (`shell::files`); the renderer never names a path, it only gets
//! back the one the user chose.

use std::collections::VecDeque;
use std::io::{self, Read as _, Write as _};
use std::path::{Path, PathBuf};
use std::sync::Mutex as StdMutex;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::error::{AppCode, AppError};
use crate::ipc::commands;
use crate::shell::files::{FilePurpose, FileRequest};
use crate::state::AppState;

pub(crate) const EXCLUDED: &[(&str, &str)] = &[];

const MAX_CHOSEN_PATHS: usize = 256;
const MAX_LISTED_BACKUPS: usize = 512;

/// Paths the user picked in an OS open dialog (`choose_file_path`) or that
/// the app itself listed or wrote in its backup directory. Restore and import
/// commands accept only paths recorded here.
#[derive(Default)]
pub(crate) struct ChosenFiles {
    inner: StdMutex<ChosenFilesInner>,
}

#[derive(Default)]
struct ChosenFilesInner {
    chosen: VecDeque<(PathBuf, FilePurpose)>,
    listed_backups: VecDeque<PathBuf>,
}

impl ChosenFiles {
    pub(crate) fn record_chosen(&self, path: PathBuf, purpose: FilePurpose) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner
            .chosen
            .retain(|(existing, p)| !(existing == &path && *p == purpose));
        inner.chosen.push_back((path, purpose));
        while inner.chosen.len() > MAX_CHOSEN_PATHS {
            inner.chosen.pop_front();
        }
    }

    pub(crate) fn is_chosen(&self, path: &Path, allowed: &[FilePurpose]) -> bool {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner
            .chosen
            .iter()
            .any(|(existing, purpose)| existing == path && allowed.contains(purpose))
    }

    pub(crate) fn record_listed_backup(&self, path: PathBuf) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.listed_backups.retain(|existing| existing != &path);
        inner.listed_backups.push_back(path);
        while inner.listed_backups.len() > MAX_LISTED_BACKUPS {
            inner.listed_backups.pop_front();
        }
    }

    pub(crate) fn is_listed_backup(&self, path: &Path) -> bool {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.listed_backups.iter().any(|existing| existing == path)
    }
}

/// A file the user opened.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct OpenedFile {
    /// The file's name, without its directory.
    pub name: String,
    /// Its bytes, base64.
    #[ts(type = "string")]
    #[serde(with = "crate::dto::base64")]
    pub data: Vec<u8>,
}

commands! {
    /// Shows the open dialog for `purpose` and reads the chosen file; `null`
    /// when the user cancelled. `app.file_too_large` at or above the
    /// purpose's limit (a PSBT: 100 MiB, dash-qt's), `app.file_read` when it
    /// cannot be read.
    #[facade()]
    fn open_file(state, purpose: FilePurpose) -> Option<OpenedFile> {
        refuse_shared_open(purpose)?;
        open(&state, purpose).await
    }

    /// Shows the save dialog for `purpose`, offering `suggested_name`, and
    /// writes `data` (base64) there, readable by the user only (0600 on
    /// Unix). A file already there is replaced only after the OS's own
    /// question, and whole: the bytes go to a new file that then takes its
    /// place. Returns the path, `null` when the user cancelled.
    #[facade()]
    fn save_file_as(state, purpose: FilePurpose, suggested_name: String, data: String) -> Option<String> {
        use ::base64::Engine as _;
        let data = ::base64::engine::general_purpose::STANDARD
            .decode(data)
            .map_err(|e| AppError::invalid_argument(format!("data: {e}")))?;
        // A phone has no folder to save in: the share sheet takes the file
        // (Save to Files or Drive, a message, …). The name stands for the path.
        #[cfg(mobile)]
        {
            let _ = purpose;
            let shared = crate::api::device::share_file(&state, &suggested_name, &data, false).await?;
            return Ok(shared.then_some(suggested_name));
        }
        #[cfg_attr(mobile, allow(unreachable_code))]
        let Some(path) = choose(&state, purpose, true, Some(suggested_name)).await? else {
            return Ok(None);
        };
        let text = utf8(path.clone())?;
        write_chosen(path, data).await?;
        Ok(Some(text))
    }

    /// The dialog alone, for a file the engine reads or writes itself (U-04's
    /// backups, exports and imports): the path the user chose, `null` when
    /// they cancelled. A save dialog asks before naming an existing file.
    #[facade()]
    fn choose_file_path(state, purpose: FilePurpose, save: bool, suggested_name: Option<String>) -> Option<String> {
        if !save {
            refuse_shared_open(purpose)?;
        }
        let Some(path) = choose(&state, purpose, save, suggested_name).await? else {
            return Ok(None);
        };
        let text = utf8(path.clone())?;
        if !save && matches!(purpose, FilePurpose::WalletFile | FilePurpose::WalletBackup) {
            state.chosen_files.record_chosen(path, purpose);
        }
        Ok(Some(text))
    }
}

/// A shared-masternode message or a standby dissolution is opened by dw-app
/// itself (`mn_shared_import_file`), never through the renderer; so is a
/// masternode key file (`mn_import_keys_file`), whose lines are secrets.
fn refuse_shared_open(purpose: FilePurpose) -> Result<(), AppError> {
    if matches!(
        purpose,
        FilePurpose::SharedMasternodeMessage | FilePurpose::StandbyDissolution
    ) {
        return Err(AppError::invalid_argument(
            "a shared-masternode file is read by mn_shared_import_file, never handed to the renderer",
        ));
    }
    if purpose == FilePurpose::MasternodeKeys {
        return Err(AppError::invalid_argument(
            "a masternode key file is read by mn_import_keys_file, never handed to the renderer",
        ));
    }
    Ok(())
}

/// `open_file`'s dialog and read, for the commands that read a file the
/// user picks (`scan_qr_file`).
pub(crate) async fn open(state: &AppState, purpose: FilePurpose) -> Result<Option<OpenedFile>, AppError> {
    let Some(path) = choose(state, purpose, false, None).await? else {
        return Ok(None);
    };
    let max = purpose.spec().max_bytes;
    let data = tauri::async_runtime::spawn_blocking(move || read_capped(&path, max).map(|d| (path, d)))
        .await
        .map_err(|e| AppError::app(AppCode::FileRead, e.to_string()))?;
    let (path, data) = data?;
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    Ok(Some(OpenedFile { name, data }))
}

/// The save dialog for a file dw-app writes itself (a standby dissolution):
/// the chosen path, `None` when the user cancelled.
pub(crate) async fn choose_save(
    state: &AppState,
    purpose: FilePurpose,
    suggested_name: String,
) -> Result<Option<PathBuf>, AppError> {
    choose(state, purpose, true, Some(suggested_name)).await
}

/// Writes `data` whole to a private file at the path the save dialog returned.
pub(crate) async fn write_chosen(
    path: PathBuf,
    data: impl AsRef<[u8]> + Send + 'static,
) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || write_owner_only(&path, data.as_ref()))
        .await
        .map_err(|e| AppError::app(AppCode::FileWrite, e.to_string()))?
        .map_err(|e| AppError::app(AppCode::FileWrite, e.to_string()))
}

async fn choose(
    state: &AppState,
    purpose: FilePurpose,
    save: bool,
    suggested_name: Option<String>,
) -> Result<Option<PathBuf>, AppError> {
    let (start_directory, suggested_name) = if !save
        && matches!(
            purpose,
            FilePurpose::WalletFile | FilePurpose::WalletBackup
        ) {
        suggested_name
            .as_deref()
            .map(open_dialog_hint)
            .unwrap_or((None, None))
    } else {
        (None, suggested_name.and_then(|n| bare_file_name(&n)))
    };
    let request = FileRequest {
        purpose,
        save,
        start_directory,
        suggested_name,
    };
    let chosen = state
        .shell
        .choose(request)
        .await
        .map_err(|e| AppError::app(AppCode::FileDialog, e))?;
    Ok(match chosen {
        Some(path) if save => Some(collapse_unless_taken(path, purpose.spec().extensions)),
        other => other,
    })
}

/// `collapse_doubled_extension`, but only onto a path that is not there. The dialog asked its
/// overwrite question about the doubled name, which does not exist; collapsing onto a file that
/// does would replace it without that question (and `choose_file_path`'s writers, such as a
/// `.dwbackup`, would too). Then the dialog's own path stands. We accept the race between this
/// check and the write: a file that appears in between is replaced, as with any save.
fn collapse_unless_taken(path: PathBuf, extensions: &[&str]) -> PathBuf {
    let collapsed = collapse_doubled_extension(path.clone(), extensions);
    // `symlink_metadata`: a dangling symlink is a file the user would be asked about, too.
    match std::fs::symlink_metadata(&collapsed) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => collapsed,
        _ => path,
    }
}

/// `name.csv.csv` -> `name.csv`. The save dialog selects only the stem of the suggested name, so a
/// name typed over it with its extension ends up with the extension twice (0.1.x row 27). Only the
/// purpose's own extensions, only an exact repeat, and never down to an empty stem.
fn collapse_doubled_extension(path: PathBuf, extensions: &[&str]) -> PathBuf {
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
        return path;
    };
    for ext in extensions {
        let doubled = format!(".{ext}.{ext}");
        let lower = name.to_ascii_lowercase();
        if lower.ends_with(&doubled) && name.len() > doubled.len() {
            // ASCII-lowercasing keeps byte offsets, so the cut is on a char boundary.
            return path.with_file_name(&name[..name.len() - ext.len() - 1]);
        }
    }
    path
}

/// Splits a typed path hint for a wallet open dialog into a starting folder
/// and optional file name without trimming trailing spaces in the file name.
fn open_dialog_hint(raw: &str) -> (Option<PathBuf>, Option<String>) {
    if raw.trim().is_empty() || raw.chars().any(char::is_control) {
        return (None, None);
    }
    if let Some(sep) = raw.rfind(['/', '\\']) {
        let dir_part = &raw[..sep];
        let name_part = &raw[sep + 1..];
        let dir = if dir_part.is_empty()
            || (dir_part.len() == 2
                && dir_part.as_bytes()[0].is_ascii_alphabetic()
                && dir_part.as_bytes()[1] == b':')
        {
            PathBuf::from(&raw[..=sep])
        } else {
            PathBuf::from(dir_part)
        };
        (Some(dir), open_file_name(name_part))
    } else if raw == "~" {
        (Some(PathBuf::from("~")), None)
    } else {
        (None, open_file_name(raw))
    }
}

fn open_file_name(name: &str) -> Option<String> {
    if name.trim().is_empty() || name == "." || name == ".." || name.chars().any(char::is_control)
    {
        return None;
    }
    Some(name.chars().take(200).collect())
}

/// The renderer's suggestion as a bare file name: no directory part (either
/// separator), no control characters, at most 200 characters; `None` when
/// nothing is left. The dialog then opens where the OS would, never where a
/// page chose.
fn bare_file_name(name: &str) -> Option<String> {
    let last = name.rsplit(['/', '\\']).next().unwrap_or_default();
    let clean: String = last.chars().filter(|c| !c.is_control()).take(200).collect();
    let clean = clean.trim();
    (!clean.is_empty() && clean != "." && clean != "..").then(|| clean.to_owned())
}

/// The engine's paths are strings: a path that is not UTF-8 cannot reach it.
fn utf8(path: PathBuf) -> Result<String, AppError> {
    path.into_os_string()
        .into_string()
        .map_err(|_| AppError::app(AppCode::FileDialog, "the chosen path is not valid UTF-8"))
}

/// The regular file at `path`, refused at `max` bytes or more before and
/// while it is read.
fn read_capped(path: &Path, max: u64) -> Result<Vec<u8>, AppError> {
    let read_error = |e: io::Error| AppError::app(AppCode::FileRead, e.to_string());
    let too_large = || {
        AppError::app(
            AppCode::FileTooLarge,
            format!("the file must be smaller than {} MiB", max / (1024 * 1024)),
        )
    };
    let not_regular = || AppError::app(AppCode::FileRead, "not a regular file");
    // Checked before the open too: opening a FIFO for reading would wait for a writer.
    if !std::fs::metadata(path).map_err(read_error)?.is_file() {
        return Err(not_regular());
    }
    let file = std::fs::File::open(path).map_err(read_error)?;
    let meta = file.metadata().map_err(read_error)?;
    if !meta.is_file() {
        return Err(not_regular());
    }
    if meta.len() >= max {
        return Err(too_large());
    }
    let mut data = Vec::with_capacity(meta.len() as usize);
    file.take(max).read_to_end(&mut data).map_err(read_error)?;
    if data.len() as u64 >= max {
        return Err(too_large());
    }
    Ok(data)
}

/// Writes `data` to a new owner-only file beside `path` and renames it onto
/// `path`: a reader never sees half the bytes, and a file that was there is
/// replaced whole, with the new file's mode.
fn write_owner_only(path: &Path, data: &[u8]) -> io::Result<()> {
    let name = path
        .file_name()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "no file name"))?;
    let dir = path
        .parent()
        .filter(|d| !d.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let (part, mut file) = (0..100)
        .find_map(|n| {
            let mut part_name = std::ffi::OsString::from(".");
            part_name.push(name);
            part_name.push(format!(".{}-{n}.part", std::process::id()));
            let part = dir.join(part_name);
            match dw_fs::create_new_owner_only(&part) {
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => None,
                opened => Some(opened.map(|f| (part, f))),
            }
        })
        .unwrap_or_else(|| {
            Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                "no free temporary name",
            ))
        })?;
    let written = file.write_all(data).and_then(|()| file.sync_all());
    drop(file);
    let written = written.and_then(|()| std::fs::rename(&part, path));
    if written.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    written
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_doubled_extension_is_collapsed() {
        let fix = |p: &str, e: &[&str]| collapse_doubled_extension(PathBuf::from(p), e);
        assert_eq!(fix("/h/w1-history.csv.csv", &["csv"]), PathBuf::from("/h/w1-history.csv"));
        assert_eq!(fix("/h/DashPay Desktop history.CSV.csv", &["csv"]), PathBuf::from("/h/DashPay Desktop history.CSV"));
        assert_eq!(fix("/h/a.b.csv.csv", &["csv"]), PathBuf::from("/h/a.b.csv"));
        // Left alone: one extension, a different one, a repeat that is not exact, no stem.
        assert_eq!(fix("/h/a.csv", &["csv"]), PathBuf::from("/h/a.csv"));
        assert_eq!(fix("/h/a.txt.csv", &["csv"]), PathBuf::from("/h/a.txt.csv"));
        assert_eq!(fix("/h/a.csv.csv.bak", &["csv"]), PathBuf::from("/h/a.csv.csv.bak"));
        assert_eq!(fix("/h/.csv.csv", &["csv"]), PathBuf::from("/h/.csv.csv"));
        assert_eq!(fix("/h/a.csv.csv", &["psbt"]), PathBuf::from("/h/a.csv.csv"));
        assert_eq!(fix("/h/a.dat.dat", &["dwbackup", "txt", "dat"]), PathBuf::from("/h/a.dat"));
    }

    #[test]
    fn a_doubled_extension_is_collapsed_only_onto_a_free_name() {
        let dir = dw_testutil::private_tempdir();
        let doubled = dir.path().join("x.csv.csv");
        let single = dir.path().join("x.csv");
        assert_eq!(collapse_unless_taken(doubled.clone(), &["csv"]), single);
        // A file there: the dialog never asked about it, so its path stands.
        std::fs::write(&single, b"keep").unwrap();
        assert_eq!(collapse_unless_taken(doubled.clone(), &["csv"]), doubled);
        assert_eq!(std::fs::read(&single).unwrap(), b"keep");
        // A dangling symlink counts as taken.
        std::fs::remove_file(&single).unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.path().join("nowhere"), &single).unwrap();
            assert_eq!(collapse_unless_taken(doubled.clone(), &["csv"]), doubled);
        }
    }

    #[test]
    fn files_are_read_below_their_limit_only() {
        let dir = dw_testutil::private_tempdir();
        let path = dir.path().join("a.psbt");
        std::fs::write(&path, [7u8; 10]).unwrap();
        assert_eq!(read_capped(&path, 11).unwrap(), [7u8; 10]);
        let e = read_capped(&path, 10).unwrap_err();
        assert_eq!(e.code_str(), AppCode::FileTooLarge.as_str());
        assert!(e.to_string().contains("smaller than"), "{e}");
        let e = read_capped(dir.path(), 11).unwrap_err();
        assert_eq!(e.code_str(), AppCode::FileRead.as_str());
        let e = read_capped(&dir.path().join("missing"), 11).unwrap_err();
        assert_eq!(e.code_str(), AppCode::FileRead.as_str());
    }

    #[test]
    fn a_suggested_name_is_a_bare_file_name() {
        assert_eq!(bare_file_name("yPay-1.5 tDASH.psbt").as_deref(), Some("yPay-1.5 tDASH.psbt"));
        assert_eq!(bare_file_name("../../.bashrc").as_deref(), Some(".bashrc"));
        assert_eq!(bare_file_name("C:\\Users\\x\\a.csv").as_deref(), Some("a.csv"));
        assert_eq!(bare_file_name("a\nb\u{7}.csv").as_deref(), Some("ab.csv"));
        assert_eq!(bare_file_name("dir/").as_deref(), None);
        assert_eq!(bare_file_name("..").as_deref(), None);
        assert_eq!(bare_file_name(&"x".repeat(300)).map(|n| n.len()), Some(200));
    }

    #[test]
    fn open_dialog_hint_splits_folder_and_preserves_trailing_space_name() {
        assert_eq!(
            open_dialog_hint("/home/user/Documents/wallet.dat"),
            (
                Some(PathBuf::from("/home/user/Documents")),
                Some("wallet.dat".to_owned())
            )
        );
        assert_eq!(
            open_dialog_hint("/home/user/Documents/backup.dwbackup "),
            (
                Some(PathBuf::from("/home/user/Documents")),
                Some("backup.dwbackup ".to_owned())
            )
        );
        assert_eq!(
            open_dialog_hint("/home/user/Documents/"),
            (Some(PathBuf::from("/home/user/Documents")), None)
        );
        assert_eq!(
            open_dialog_hint("/wallet.dat"),
            (Some(PathBuf::from("/")), Some("wallet.dat".to_owned()))
        );
        assert_eq!(
            open_dialog_hint("C:\\wallet.dat"),
            (Some(PathBuf::from("C:\\")), Some("wallet.dat".to_owned()))
        );
        assert_eq!(
            open_dialog_hint("~/Documents/dump.txt"),
            (
                Some(PathBuf::from("~/Documents")),
                Some("dump.txt".to_owned())
            )
        );
        assert_eq!(open_dialog_hint("~"), (Some(PathBuf::from("~")), None));
        assert_eq!(
            open_dialog_hint("wallet.dat"),
            (None, Some("wallet.dat".to_owned()))
        );
        assert_eq!(open_dialog_hint("/home/user/\0evil"), (None, None));
        assert_eq!(open_dialog_hint("   "), (None, None));
    }

    #[test]
    fn the_psbt_limit_is_dash_qts() {
        assert_eq!(FilePurpose::Psbt.spec().max_bytes, 100 * 1024 * 1024);
    }

    #[test]
    fn a_profile_picture_may_be_as_large_as_the_avatar_pipeline_takes() {
        // DP4-02: a `File` source of at most 5 MiB; `max_bytes` is the first size refused.
        assert_eq!(FilePurpose::AvatarImage.spec().max_bytes, 5 * 1024 * 1024 + 1);
    }

    #[test]
    fn saved_files_are_the_users_alone_and_replace_whole() {
        let dir = dw_testutil::private_tempdir();
        let path = dir.path().join("tx.psbt");
        write_owner_only(&path, b"one").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"one");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
            write_owner_only(&path, b"two").unwrap();
            let mode = std::fs::metadata(&path).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        #[cfg(not(unix))]
        write_owner_only(&path, b"two").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"two");
        // No temporary file stays behind.
        let names: Vec<_> = std::fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(names, ["tx.psbt"]);
        // A directory in the way is an error, and leaves nothing either.
        std::fs::create_dir(dir.path().join("sub")).unwrap();
        assert!(write_owner_only(&dir.path().join("sub"), b"x").is_err());
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 2);
    }

    #[test]
    fn chosen_files_tracks_purposes_listed_backups_and_bounds() {
        let files = ChosenFiles::default();
        let backup = PathBuf::from("/tmp/a.dwbackup");
        let wallet = PathBuf::from("/tmp/wallet.dat");
        assert!(!files.is_chosen(&backup, &[FilePurpose::WalletBackup, FilePurpose::WalletFile]));
        files.record_chosen(backup.clone(), FilePurpose::WalletBackup);
        assert!(files.is_chosen(&backup, &[FilePurpose::WalletBackup]));
        assert!(!files.is_chosen(&backup, &[FilePurpose::WalletFile]));
        files.record_chosen(wallet.clone(), FilePurpose::WalletFile);
        assert!(files.is_chosen(&wallet, &[FilePurpose::WalletFile]));
        assert!(!files.is_listed_backup(&backup));
        files.record_listed_backup(backup.clone());
        assert!(files.is_listed_backup(&backup));

        for i in 0..=MAX_CHOSEN_PATHS {
            files.record_chosen(PathBuf::from(format!("/tmp/p-{i}")), FilePurpose::WalletFile);
        }
        assert!(!files.is_chosen(&backup, &[FilePurpose::WalletBackup]));
        assert!(files.is_chosen(
            &PathBuf::from(format!("/tmp/p-{MAX_CHOSEN_PATHS}")),
            &[FilePurpose::WalletFile]
        ));
    }
}
