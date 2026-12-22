//! Every parser on damaged and random input: an answer or an error, never a panic.

use std::io::Cursor;

use dw_legacy::crypt::SealedBlob;
use dw_legacy::prefs::Prefs;
use dw_legacy::{Secret, android, chain_list, keychain, security, wallet_file};
use proptest::prelude::*;

const FILES: [&[u8]; 7] = [
    include_bytes!("../testdata/wallet-plain.pb"),
    include_bytes!("../testdata/wallet-24-words.pb"),
    include_bytes!("../testdata/pending-payments.preferences_pb"),
    include_bytes!("../testdata/platform-identity.preferences_pb"),
    include_bytes!("../testdata/chain-list-two.bplist"),
    include_bytes!("../testdata/chain-list-utf16.bplist"),
    include_bytes!("../testdata/password-under-pin.bin"),
];

fn every_parser(bytes: &[u8]) {
    if let Ok(file) = wallet_file::read(Cursor::new(bytes)) {
        let _ = file.open(None);
    }
    if let Ok(store) = Prefs::parse(bytes) {
        let _ = android::pending_payments(&store);
        let _ = android::registration(&store);
    }
    if let Ok(ids) = chain_list::decode(bytes) {
        assert!(ids.len() <= 1024);
    }
    let _ = SealedBlob::parse(bytes);
    let _ = keychain::metadata(bytes);
    let _ = keychain::phrase(Secret::new(bytes.to_vec()));
    let _ = security::pin(Secret::new(bytes.to_vec()));
}

proptest! {
    #[test]
    fn random_bytes(bytes in proptest::collection::vec(any::<u8>(), 0..600)) {
        every_parser(&bytes);
    }

    #[test]
    fn a_fixture_with_bytes_changed(
        file in 0..FILES.len(),
        changes in proptest::collection::vec((any::<prop::sample::Index>(), any::<u8>()), 1..6),
        cut in any::<prop::sample::Index>(),
    ) {
        let mut bytes = FILES[file].to_vec();
        for (at, value) in changes {
            let at = at.index(bytes.len());
            bytes[at] = value;
        }
        every_parser(&bytes);
        bytes.truncate(cut.index(bytes.len()));
        every_parser(&bytes);
    }
}

/// A list whose objects refer to themselves and to each other: read, or refused, at once.
#[test]
fn a_list_that_refers_to_itself_ends() {
    let list = FILES[4];
    for at in 8..list.len() - 32 {
        for value in [0, 1, 2, 0xa1, 0xaf, 0xd1, 0x80] {
            let mut bytes = list.to_vec();
            bytes[at] = value;
            let _ = chain_list::decode(&bytes);
        }
    }
}
