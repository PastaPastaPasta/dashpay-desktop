//! Blocks a wallet counts as scanned although dash-spv never looked at them:
//! an empty place among the block filters it has stored, or among the block
//! headers, below one that is filled. It takes either for a block without a
//! payment. Chain data stored by an older version can have such a place, and
//! the next scan writes an empty file where one was missing, so nothing looks
//! wrong later.
//!
//! One look at all of dash-spv's files, at the first start with this code and
//! before dash-spv opens them, finds what is left. A wallet scanned past an
//! empty place goes back to just below it. The filters from there up are
//! deleted and fetched again. With one among the headers all chain data goes,
//! as in a reset: dash-spv would delete it too, but file by file, which cut
//! short could leave the next empty place. So too with one among the filter
//! headers, which no scan reads. Every wallet then goes back over its last
//! blocks ([`over_a_fork`]).

use std::cell::Cell;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::Ordering;

use key_wallet::wallet::managed_wallet_info::wallet_info_interface::WalletInfoInterface;

use tokio::sync::watch;

use crate::chain_files::{SetAside, sync_dir, unless_held};
use crate::session::{Manager, NetworkSession, SPV_DIR, blocking_io};
use crate::{EngineError, EngineEvent, WalletId, events::NoticeCode};

/// One kind of dash-spv's `segment_NNNNNN.dat` files: so many items each, one
/// after the other, then a checksum, which dash-spv checks itself.
struct Store {
    folder: &'static str,
    per_file: u32,
    /// Whether each place holds an item, from the bytes before the checksum;
    /// `None` for bytes of another form.
    places: fn(&[u8]) -> Option<Vec<bool>>,
}

const FILTERS: Store = Store {
    folder: "filters",
    per_file: 2_000,
    places: filter_places,
};
const HEADERS: Store = Store {
    folder: "block_headers",
    per_file: 10_000,
    places: header_places,
};
const FILTER_HEADERS: Store = Store {
    folder: "filter_headers",
    per_file: 50_000,
    places: filter_header_places,
};
const CHECKSUM: usize = 32;

/// dw-appdb setting (global scope): the look is done.
pub(crate) const LOOKED: &str = "chain_gaps.looked";

/// The heights of the first and the last item missing below a stored one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Gap {
    first: u32,
    last: u32,
}

/// What the look found.
#[derive(Debug, Default, PartialEq, Eq)]
struct Gaps {
    filters: Option<Gap>,
    headers: Option<Gap>,
    filter_headers: Option<Gap>,
}

/// Filters as a compact size and the bytes; none: no filter there.
fn filter_places(mut data: &[u8]) -> Option<Vec<bool>> {
    let mut take = |n: usize| {
        let (head, rest) = data.split_at_checked(n)?;
        data = rest;
        Some(head)
    };
    let mut places = Vec::with_capacity(FILTERS.per_file as usize);
    for _ in 0..FILTERS.per_file {
        let size = match take(1)?[0] {
            0xfd => u16::from_le_bytes(take(2)?.try_into().ok()?).into(),
            0xfe => u32::from_le_bytes(take(4)?.try_into().ok()?),
            0xff => return None,
            size => size.into(),
        };
        take(usize::try_from(size).ok()?)?;
        places.push(size > 0);
    }
    data.is_empty().then_some(places)
}

/// Headers of 80 bytes and their hash. An empty place holds a header of the
/// highest version and time and a previous hash of ones.
fn header_places(data: &[u8]) -> Option<Vec<bool>> {
    let (headers, rest) = data.as_chunks::<112>();
    let empty = |h: &[u8; 112]| h[..4] == i32::MAX.to_le_bytes() && h[4..80] == [0xff; 76];
    (rest.is_empty() && headers.len() == HEADERS.per_file as usize)
        .then(|| headers.iter().map(|h| !empty(h)).collect())
}

/// Hashes; none is zero.
fn filter_header_places(data: &[u8]) -> Option<Vec<bool>> {
    let (hashes, rest) = data.as_chunks::<32>();
    (rest.is_empty() && hashes.len() == FILTER_HEADERS.per_file as usize)
        .then(|| hashes.iter().map(|h| *h != [0; 32]).collect())
}

/// The stored files of `store` by number, the lowest first.
fn files(data_dir: &Path, store: &Store) -> io::Result<Vec<(u32, PathBuf)>> {
    let folder = data_dir.join(SPV_DIR).join(store.folder);
    let entries = match std::fs::read_dir(folder) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        entries => entries?,
    };
    let mut files = Vec::new();
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name();
        let number = (name.to_str()).and_then(|n| {
            n.strip_prefix("segment_")?
                .strip_suffix(".dat")?
                .parse()
                .ok()
        });
        files.extend(number.map(|n| (n, entry.path())));
    }
    files.sort_unstable_by_key(|(n, _)| *n);
    Ok(files)
}

/// What is missing between the lowest and the highest item of `store`. What
/// is still to be fetched is not: it lies above, or below while older history
/// is added. A file of another form counts as whole: dash-spv judges it.
/// `read` hears the size of each file read; an error of its ends the look.
fn find(
    data_dir: &Path,
    store: &Store,
    read: &dyn Fn(u64) -> io::Result<()>,
) -> io::Result<Option<Gap>> {
    let mut gap: Option<Gap> = None;
    // The first of the empty places not yet followed by an item.
    let mut empty: Option<u32> = None;
    // Where the next file starts, once an item was seen.
    let mut next: Option<u32> = None;
    for (number, path) in files(data_dir, store)? {
        let Some(start) = number.checked_mul(store.per_file) else {
            break;
        };
        if let Some(missing) = next.filter(|next| *next < start) {
            empty.get_or_insert(missing);
        }
        let bytes = unless_held(|| std::fs::read(&path))?;
        read(bytes.len() as u64)?;
        let places = (bytes.len().checked_sub(CHECKSUM))
            .and_then(|items| (store.places)(&bytes[..items]))
            .unwrap_or_else(|| vec![true; store.per_file as usize]);
        let mut seen = next.is_some();
        for (height, stored) in (start..).zip(places) {
            if !stored {
                if seen {
                    empty.get_or_insert(height);
                }
                continue;
            }
            seen = true;
            if let Some(first) = empty.take() {
                let last = height - 1;
                gap = Some(gap.map_or(Gap { first, last }, |g| Gap { last, ..g }));
            }
        }
        next = seen.then(|| start.saturating_add(store.per_file));
    }
    Ok(gap)
}

/// Deletes the filters from the file that holds `height`, the first missing
/// one, up. The lowest goes first: whatever ends it halfway, the next look
/// finds a gap below the others, or dash-spv nothing below them.
fn cut(data_dir: &Path, height: u32) -> io::Result<()> {
    let from = height / FILTERS.per_file;
    for (_, path) in (files(data_dir, &FILTERS)?.into_iter()).skip_while(|(n, _)| *n < from) {
        crate::chain_files::cut(data_dir, "chain_gaps.cut")?;
        unless_held(|| std::fs::remove_file(&path))?;
    }
    Ok(())
}

/// The checkpoint just below what a wallet, scanned to `synced`, was scanned
/// past, if anything.
fn back_to(gaps: &[Gap], synced: u32, birth: u32) -> Option<u32> {
    (gaps.iter())
        .filter(|gap| synced >= gap.first && birth <= gap.last)
        .map(|gap| gap.first.max(birth).saturating_sub(1))
        .min()
}

/// As [`back_to`], for blocks a fork replaced while the app was closed. dash-spv
/// tells one from the headers it has stored: without them the wallet scans
/// more blocks again than ChainLocks leave open to a fork.
fn over_a_fork(synced: u32, birth: u32) -> Option<u32> {
    let checkpoint = synced.saturating_sub(100).max(birth.saturating_sub(1));
    (checkpoint < synced).then_some(checkpoint)
}

impl NetworkSession {
    /// The one look for blocks passed over, and the wallets' way back to them
    /// (module doc). dash-spv must not run, nor start after an error: it
    /// would scan past them again, or delete what shows them. `cancel` ends
    /// the look, not a repair.
    pub(crate) async fn repair_chain_gaps(
        &self,
        manager: &Manager,
        cancel: Option<&watch::Receiver<bool>>,
    ) -> Result<(), EngineError> {
        // Every restart ends here: its caller can hold `wallet_lifecycle`.
        if self.chain_looked.load(Ordering::SeqCst) {
            return Ok(());
        }
        let looked = self.appdb_op(|db| db.setting(dw_appdb::GLOBAL_SCOPE, LOOKED));
        if looked.await?.is_some() {
            return Ok(());
        }
        let (dir, hub) = (self.data_dir().to_path_buf(), Arc::clone(&self.hub));
        let cancel = cancel.cloned();
        let find = move || {
            let mut size = 0;
            for store in [&FILTERS, &HEADERS, &FILTER_HEADERS] {
                for (_, path) in files(&dir, store)? {
                    size += std::fs::metadata(path)?.len();
                }
            }
            let done = Cell::new(0);
            // A stop of SPV, a quit too, waits for this: it ends at the next
            // file, and the next start looks again.
            let read = |bytes| {
                if cancel.as_ref().is_some_and(|cancel| *cancel.borrow()) {
                    return Err(io::ErrorKind::Interrupted.into());
                }
                done.set(done.get() + bytes);
                hub.data_checked(done.get(), size);
                Ok(())
            };
            io::Result::Ok(Gaps {
                filters: find(&dir, &FILTERS, &read)?,
                headers: find(&dir, &HEADERS, &read)?,
                filter_headers: find(&dir, &FILTER_HEADERS, &read)?,
            })
        };
        let gaps = blocking_io(&self.rt, self.data_dir(), "chain data", find).await??;
        if gaps != Gaps::default() {
            self.repair_gaps(manager, gaps).await?;
        }
        self.chain_looked.store(true, Ordering::SeqCst);
        if let Err(e) = self.store_looked().await {
            // Nothing is left to find: the next start only looks in vain.
            tracing::warn!(error = %e, "could not store that the chain data was looked through");
        }
        Ok(())
    }

    /// After the deletions are on disk, those of a run cut short too: a power
    /// cut must not bring an empty place back that nothing looks for.
    async fn store_looked(&self) -> Result<(), EngineError> {
        let folder = self.data_dir().join(SPV_DIR).join(FILTERS.folder);
        let sync = move || match sync_dir(&folder) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
            synced => synced,
        };
        blocking_io(&self.rt, self.data_dir(), "block filters", sync).await??;
        self.appdb_op(|db| db.set_setting_durable(dw_appdb::GLOBAL_SCOPE, LOOKED, Some("1")))
            .await
    }

    async fn repair_gaps(&self, manager: &Manager, found: Gaps) -> Result<(), EngineError> {
        // No wallet opens or closes between the lists below.
        let _wallets = self.wallet_lifecycle.hold().await;
        let gaps: Vec<Gap> = found.filters.into_iter().chain(found.headers).collect();
        let every_file = found.headers.or(found.filter_headers).is_some();
        let goes_back = |synced, birth| {
            let fork = every_file.then(|| over_a_fork(synced, birth)).flatten();
            back_to(&gaps, synced, birth).into_iter().chain(fork).min()
        };
        let mut missed = false;
        let open: Vec<(WalletId, u32)> = {
            let wm = manager.wallet_manager_arc();
            let wm = wm.read().await;
            (wm.get_all_wallet_infos().iter())
                .filter_map(|(id, info)| {
                    let core = &info.core_wallet;
                    let (synced, birth) = (core.synced_height(), core.birth_height());
                    missed |= back_to(&gaps, synced, birth).is_some();
                    Some((WalletId(*id), goes_back(synced, birth)?))
                })
                .collect()
        };
        // Stored before anything is deleted: a quit in between scans again.
        for (wallet, checkpoint) in &open {
            self.record_rewind(manager, *wallet, *checkpoint).await?;
        }
        let closed = self.record_closed_rewinds(goes_back).await?;
        // Lowered before it too: should the deletion fail halfway, the next
        // SPV start of this session finds the wallets back already.
        for (wallet, checkpoint) in &open {
            self.rewind_recorded(manager, *wallet, *checkpoint).await?;
            self.refresh_wallet_state(manager, *wallet).await;
        }
        let dir = self.data_dir().to_path_buf();
        let delete = move || {
            if every_file {
                return SetAside::take(&dir)?.map_or(Ok(()), SetAside::delete);
            }
            found.filters.map_or(Ok(()), |gap| cut(&dir, gap.first))
        };
        blocking_io(&self.rt, self.data_dir(), "chain data", delete).await??;
        tracing::warn!(
            filters = found.filters.is_some(),
            headers = found.headers.is_some(),
            filter_headers = found.filter_headers.is_some(),
            wallets = open.len() + closed,
            "the stored chain data had empty places: wallets go back to scan again"
        );
        // A closed wallet goes back when it is opened, and nothing waits now.
        if missed {
            self.sink.emit(EngineEvent::Notice {
                network: Some(self.network.clone()),
                code: NoticeCode::BlocksMissed,
                detail: String::new(),
            });
        }
        Ok(())
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    const ALL: u32 = FILTERS.per_file;

    /// A filter file with a filter at the places for which `stored` says so.
    pub(crate) fn write(data_dir: &Path, number: u32, stored: impl Fn(u32) -> bool) {
        let mut bytes = Vec::new();
        for place in 0..FILTERS.per_file {
            match place % 500 {
                _ if !stored(place) => bytes.push(0),
                0 => bytes.extend([[0xfe, 0, 0, 1, 0].as_slice(), &[0; 65_536]].concat()),
                1 => bytes.extend([[0xfd, 0x2c, 0x01].as_slice(), &[0; 300]].concat()),
                2 => bytes.extend([[3].as_slice(), &[1; 3]].concat()),
                _ => bytes.extend([1, 0]),
            }
        }
        store(data_dir, &FILTERS, number, bytes);
    }

    /// As [`write`], a header file.
    pub(crate) fn write_headers(data_dir: &Path, number: u32, stored: impl Fn(u32) -> bool) {
        let mut bytes = Vec::new();
        for place in 0..HEADERS.per_file {
            match stored(place) {
                true => bytes.extend([[0, 0, 0, 0x20].as_slice(), &[0xff; 108]].concat()),
                false => bytes
                    .extend([[0xff, 0xff, 0xff, 0x7f].as_slice(), &[0xff; 76], &[9; 32]].concat()),
            }
        }
        store(data_dir, &HEADERS, number, bytes);
    }

    /// As [`write`], a filter header file.
    pub(crate) fn write_filter_headers(data_dir: &Path, number: u32, stored: impl Fn(u32) -> bool) {
        let bytes = (0..FILTER_HEADERS.per_file).flat_map(|place| [u8::from(stored(place)); 32]);
        store(data_dir, &FILTER_HEADERS, number, bytes.collect());
    }

    fn store(data_dir: &Path, store: &Store, number: u32, mut bytes: Vec<u8>) {
        bytes.extend([7; CHECKSUM]);
        let path = path(data_dir, store, number);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }

    fn path(data_dir: &Path, store: &Store, number: u32) -> PathBuf {
        (data_dir.join(SPV_DIR).join(store.folder)).join(format!("segment_{number:06}.dat"))
    }

    pub(crate) fn numbers(data_dir: &Path) -> Vec<u32> {
        (files(data_dir, &FILTERS).unwrap().iter())
            .map(|(n, _)| *n)
            .collect()
    }

    fn gap(first: u32, last: u32) -> Option<Gap> {
        Some(Gap { first, last })
    }

    fn found(files: &[(u32, std::ops::Range<u32>)]) -> Option<Gap> {
        let dir = tempfile::tempdir().unwrap();
        for (number, stored) in files {
            write(dir.path(), *number, |place| stored.contains(&place));
        }
        find(dir.path(), &FILTERS, &|_| Ok(())).unwrap()
    }

    /// What dash-spv has not fetched yet is not missing: below the lowest
    /// stored filter, and above the highest.
    #[test]
    fn filters_still_to_come_are_not_missing() {
        assert_eq!(found(&[]), None);
        assert_eq!(found(&[(3, 0..ALL)]), None);
        assert_eq!(found(&[(3, 500..ALL), (4, 0..ALL), (5, 0..1)]), None);
        assert_eq!(found(&[(3, 500..700)]), None);
        assert_eq!(found(&[(3, 500..ALL), (4, 0..0)]), None);
        assert_eq!(found(&[(3, 0..0), (4, 0..ALL)]), None);
    }

    #[test]
    fn an_empty_place_below_a_stored_filter_is_found() {
        let end = found(&[(3, 0..1_500), (4, 0..10)]);
        assert_eq!(end, gap(7_500, 7_999), "the end of a file");
        let whole = gap(8_000, 9_999);
        assert_eq!(found(&[(3, 0..ALL), (4, 0..0), (5, 0..1)]), whole, "empty");
        assert_eq!(found(&[(3, 0..ALL), (5, 0..1)]), whole, "missing");
        assert_eq!(found(&[(3, 0..ALL), (4, 1..ALL)]), gap(8_000, 8_000));
        assert_eq!(
            found(&[(1, 0..5), (2, 0..ALL), (3, 0..7), (4, 6..ALL)]),
            gap(2_005, 8_005),
            "from the first to the last"
        );
    }

    #[test]
    fn an_empty_place_below_a_stored_header_is_found() {
        let dir = tempfile::tempdir().unwrap();
        let find = || find(dir.path(), &HEADERS, &|_| Ok(())).unwrap();
        assert_eq!(find(), None);
        // Anchored at a checkpoint, and still loading.
        write_headers(dir.path(), 5, |place| place >= 100);
        write_headers(dir.path(), 6, |place| place < 4_000);
        assert_eq!(find(), None);
        write_headers(dir.path(), 5, |place| (100..200).contains(&place));
        assert_eq!(find(), gap(50_200, 59_999));
        write_headers(dir.path(), 5, |place| place >= 100);
        write_headers(dir.path(), 8, |_| true);
        assert_eq!(find(), gap(64_000, 79_999));
    }

    #[test]
    fn an_empty_place_below_a_stored_filter_header_is_found() {
        let dir = tempfile::tempdir().unwrap();
        let find = || find(dir.path(), &FILTER_HEADERS, &|_| Ok(())).unwrap();
        write_filter_headers(dir.path(), 1, |place| (100..200).contains(&place));
        assert_eq!(find(), None);
        write_filter_headers(dir.path(), 2, |place| place < 5);
        assert_eq!(find(), gap(50_200, 99_999));
    }

    /// A file dash-spv will refuse hides no gap elsewhere, and is none.
    #[test]
    fn a_file_of_another_form_counts_as_whole() {
        for bytes in [&[][..], &[0; 40], &[1; 5_000]] {
            for kind in [&FILTERS, &HEADERS] {
                let dir = tempfile::tempdir().unwrap();
                let put = |number, stored: fn(u32) -> bool| match kind.folder {
                    "filters" => write(dir.path(), number, stored),
                    _ => write_headers(dir.path(), number, stored),
                };
                put(0, |_| true);
                put(1, |_| true);
                put(2, |_| true);
                std::fs::write(path(dir.path(), kind, 1), bytes).unwrap();
                assert_eq!(find(dir.path(), kind, &|_| Ok(())).unwrap(), None);
                put(0, |place| place < 5);
                let last = kind.per_file - 1;
                assert_eq!(find(dir.path(), kind, &|_| Ok(())).unwrap(), gap(5, last));
            }
        }
    }

    /// The files from the gap's up go; a cut that ends halfway leaves a gap
    /// for the next look, also where the gap's file was empty.
    #[test]
    fn a_cut_that_ends_halfway_leaves_a_gap_to_find() {
        use dw_appdb::fault::{Stage, arm};
        let dir = tempfile::tempdir().unwrap();
        let find = || find(dir.path(), &FILTERS, &|_| Ok(())).unwrap();
        let store = || {
            for number in 0..5 {
                write(dir.path(), number, |_| number != 2);
            }
        };
        store();
        assert_eq!(find(), gap(4_000, 5_999));
        for left in [&[0, 1, 2, 3, 4][..], &[0, 1, 3, 4], &[0, 1, 4]] {
            store();
            for number in (0..5).filter(|n| !left.contains(n)) {
                std::fs::remove_file(path(dir.path(), &FILTERS, number)).unwrap();
            }
            assert_eq!(find().unwrap().first, 4_000, "{left:?}");
            arm(dir.path(), "chain_gaps.cut", Stage::After);
            cut(dir.path(), 4_000).unwrap_err();
            assert_eq!(numbers(dir.path()), left);
            cut(dir.path(), 4_000).unwrap();
            assert_eq!(numbers(dir.path()), [0, 1]);
            assert_eq!(find(), None);
        }
    }

    #[test]
    fn a_wallet_goes_back_to_the_lowest_gap_it_was_scanned_past() {
        let gaps = [gap(4_100, 5_999).unwrap(), gap(2_000, 2_999).unwrap()];
        for (synced, birth, back) in [
            (7_000, 0, Some(1_999)),
            (3_500, 0, Some(1_999)),
            (7_000, 3_000, Some(4_099)),
            (7_000, 5_000, Some(4_999)),
            (7_000, 6_000, None),
            (1_999, 0, None),
            (4_099, 3_000, None),
            (4_100, 3_000, Some(4_099)),
        ] {
            assert_eq!(back_to(&gaps, synced, birth), back, "{synced} {birth}");
        }
        assert_eq!(back_to(&[gap(0, 5).unwrap()], 9, 0), Some(0));
    }

    #[test]
    fn a_wallet_goes_back_over_its_last_blocks_and_no_further_than_its_birth() {
        for (synced, birth, back) in [
            (7_000, 0, Some(6_900)),
            (7_000, 6_950, Some(6_949)),
            (60, 0, Some(0)),
            (6_999, 7_000, None),
            (0, 0, None),
        ] {
            assert_eq!(over_a_fork(synced, birth), back, "{synced} {birth}");
        }
    }
}
