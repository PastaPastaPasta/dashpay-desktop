//! The wallet file against files written by `testdata/make.py`, which shares no code with the
//! crate.

use std::io::{self, Cursor, Read, Seek, SeekFrom};

use dw_legacy::crypt::WalletKey;
use dw_legacy::wallet_file::{Account, Opened, WalletFile, read};
use dw_legacy::{LegacyError, Network};

const ENCRYPTED: &[u8] = include_bytes!("../testdata/wallet-encrypted.pb");
const PLAIN: &[u8] = include_bytes!("../testdata/wallet-plain.pb");
const WORDS_24: &[u8] = include_bytes!("../testdata/wallet-24-words.pb");
const PASSWORD: &str = "7f3d1c5a-0000-4000-8000-00000000dead";
const LEGAL: &str = "legal winner thank year wave sausage worth useful legal winner thank yellow";

fn open(file: &WalletFile, password: &str) -> Result<Opened, LegacyError> {
    let key = WalletKey::derive(file.encryption.as_ref().unwrap(), password)?;
    file.open(Some(&key))
}

#[test]
fn an_encrypted_wallet_gives_its_one_phrase_and_its_loose_keys() {
    let file = read(Cursor::new(ENCRYPTED)).unwrap();
    assert_eq!(file.network, Network::Testnet);
    assert_eq!(
        (file.loose_keys(), file.watch_only, file.unreadable),
        (2, 0, 0)
    );
    let opened = open(&file, PASSWORD).unwrap();
    // Two key chains hold the same phrase, sealed apart.
    let [phrase] = opened.phrases.as_slice() else {
        panic!("{} phrases", opened.phrases.len());
    };
    assert_eq!(phrase.words.text(), Some(LEGAL));
    assert_eq!(phrase.gives_stored_seed, Some(true));
    let loose: Vec<_> = (opened.loose.iter())
        .map(|k| (k.secret.expose()[0], k.public_key.len()))
        .collect();
    assert_eq!(loose, [(7, 33), (8, 33)]);
    assert_eq!(opened.unreadable, 0);
}

/// The keys `testdata/make.py` prints, worked out from the phrases outside this crate.
#[test]
fn the_account_keys_say_which_wallet_a_file_holds_before_it_is_opened() {
    for (bytes, bip32, bip44) in [
        (
            ENCRYPTED,
            "03dcad27fac4ec73cf32bbb6f765519b7a5f9db34fa5cb97ffa50c9e31b11d7e66 \
             e7fa4868873b47f99ac6f10a2ec135b4f41b5adda3a674620381ec520bbb26eb",
            "0366ad0674d69b66dca225c0b64b2ce257128778359b1e95ad97c82e5639629eea \
             bdcea242b2121ae1f9b6be435446465bb68e210f3ef78f1881f7254f7e065e21",
        ),
        (
            WORDS_24,
            "032536f4d6f06869e3c7b1146f5d281d9815efd2951d631f1b02ad9d1426d0ba91 \
             c91e9b9105d73f5e0b590d9100374a4e157d760531b2fd029a4dfcdd09ae6226",
            "03eff65ee5c63c7c4873a0d7bdc20def98e222ad88403ef281d2556f99953f19b8 \
             dd3b0d8e34bb330ad32c69d438ebe55a5318460821a13610b5d8868324c91363",
        ),
    ] {
        let keys: Vec<(Account, String)> = (read(Cursor::new(bytes)).unwrap().accounts.iter())
            .map(|k| {
                let (key, code) = (hex::encode(k.public_key), hex::encode(k.chain_code));
                (k.account, format!("{key} {code}"))
            })
            .collect();
        assert_eq!(
            keys,
            [
                (Account::Bip32, bip32.to_owned()),
                (Account::Bip44, bip44.to_owned())
            ]
        );
    }
    // Neither chain of this one was derived yet.
    assert!(read(Cursor::new(PLAIN)).unwrap().accounts.is_empty());
}

#[test]
fn twenty_four_words_open_at_the_old_apps_full_cost() {
    let file = read(Cursor::new(WORDS_24)).unwrap();
    assert_eq!(file.network, Network::Mainnet);
    assert_eq!(file.encryption.as_ref().unwrap().work(), 65536 * 8);
    let phrase = open(&file, PASSWORD).unwrap().phrases.remove(0);
    let words = phrase.words.text().unwrap();
    assert_eq!(words.split(' ').count(), 24);
    assert!(words.starts_with("letter advice") && words.ends_with("bless"));
    assert_eq!(phrase.gives_stored_seed, Some(true));
}

#[test]
fn a_wallet_from_before_encryption_needs_no_key() {
    let file = read(Cursor::new(PLAIN)).unwrap();
    assert!(file.encryption.is_none());
    assert_eq!(file.watch_only, 1);
    let opened = file.open(None).unwrap();
    assert_eq!(opened.phrases[0].words.text(), Some(LEGAL));
    assert_eq!(opened.phrases[0].gives_stored_seed, Some(true));
    assert_eq!(opened.loose[0].secret.expose(), [5; 32]);
}

#[test]
fn a_wrong_or_missing_key_is_never_an_empty_wallet() {
    let file = read(Cursor::new(ENCRYPTED)).unwrap();
    assert_eq!(file.open(None), Err(LegacyError::WrongKey));
    // About one wrong key in 256 passes a padding check: enough of them to meet it.
    for i in 0..40 {
        assert_eq!(
            open(&file, &format!("wrong {i}")),
            Err(LegacyError::WrongKey)
        );
    }
}

#[test]
fn a_phrase_that_does_not_give_the_stored_seed_says_so() {
    let mut other = PLAIN.to_vec();
    let at = (other.windows(LEGAL.len()))
        .position(|w| w == LEGAL.as_bytes())
        .unwrap();
    // "legal" to "regal": words still, but not this wallet's.
    other[at] = b'r';
    let opened = read(Cursor::new(other)).unwrap().open(None).unwrap();
    assert_eq!(opened.phrases[0].gives_stored_seed, Some(false));
}

#[test]
fn a_file_cut_anywhere_is_an_error_or_lacks_only_what_was_cut() {
    let whole = read(Cursor::new(PLAIN)).unwrap();
    for len in 0..PLAIN.len() {
        // A cut between two fields leaves a shorter message, which protobuf can't tell apart.
        if let Ok(cut) = read(Cursor::new(&PLAIN[..len])) {
            assert!(cut.loose_keys() <= whole.loose_keys());
            assert_eq!(cut.unreadable, 0, "{len}");
        }
    }
    assert!(read(Cursor::new(&[])).is_err());
}

#[test]
fn a_wallet_of_another_network_is_refused() {
    let mut file = vec![0x0a, 23];
    file.extend(b"org.bitcoin.production!");
    assert_eq!(
        read(Cursor::new(file)).unwrap_err(),
        LegacyError::Unsupported("network")
    );
}

#[test]
fn a_damaged_key_is_counted_and_the_others_are_kept() {
    let mut file = PLAIN.to_vec();
    // A key entry of an unknown type, one that is cut inside, and one over the limit.
    file.extend([0x1a, 2, 0x08, 9]);
    file.extend([0x1a, 3, 0x08, 1, 0x12]);
    file.extend([0x1a, 0x80, 0x80, 0x02]);
    file.extend(vec![0; 0x8000]);
    let file = read(Cursor::new(file)).unwrap();
    assert_eq!(file.unreadable, 3);
    let opened = file.open(None).unwrap();
    assert_eq!((opened.phrases.len(), opened.loose.len()), (1, 1));
    assert_eq!(opened.unreadable, 3);
}

#[test]
fn hostile_scrypt_parameters_are_refused_by_the_reader() {
    let mut file = PLAIN.to_vec();
    // n = 2^62.
    let params = [0x10, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x40];
    file.extend([0x32, params.len() as u8]);
    file.extend(params);
    assert_eq!(
        read(Cursor::new(file)).unwrap_err(),
        LegacyError::TooLarge("scrypt parameters")
    );
}

/// A file with `gap` bytes in one transaction before its last keys, which counts what is read.
struct Huge {
    head: Vec<u8>,
    gap: u64,
    tail: Vec<u8>,
    at: u64,
    read: u64,
}

impl Read for Huge {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let (head, tail_at) = (self.head.len() as u64, self.head.len() as u64 + self.gap);
        let n = if self.at < head {
            (&self.head[self.at as usize..]).read(buf)?
        } else if self.at < tail_at {
            let n = (tail_at - self.at).min(buf.len() as u64) as usize;
            buf[..n].fill(4);
            n
        } else {
            let at = ((self.at - tail_at) as usize).min(self.tail.len());
            (&self.tail[at..]).read(buf)?
        };
        self.at += n as u64;
        self.read += n as u64;
        Ok(n)
    }
}

impl Seek for Huge {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        let len = self.head.len() as u64 + self.gap + self.tail.len() as u64;
        self.at = match to {
            SeekFrom::Start(n) => n,
            SeekFrom::End(n) => len.checked_add_signed(n).unwrap(),
            SeekFrom::Current(n) => self.at.checked_add_signed(n).unwrap(),
        };
        Ok(self.at)
    }
}

#[test]
fn a_five_gigabyte_file_is_read_around_its_transactions() {
    // dashj can't open a file of 2 GiB or more.
    let gap: u64 = 5 << 30;
    let mut head = b"\x0a\x17org.darkcoin.production".to_vec();
    head.push(0x22);
    let mut n = gap;
    while n >= 0x80 {
        head.push(n as u8 | 0x80);
        n >>= 7;
    }
    head.push(n as u8);
    let mut huge = Huge {
        head,
        gap,
        tail: PLAIN.to_vec(),
        at: 0,
        read: 0,
    };
    let opened = read(&mut huge).unwrap().open(None).unwrap();
    assert_eq!(opened.phrases[0].words.text(), Some(LEGAL));
    assert!(huge.read < 1 << 20, "{} bytes read", huge.read);
}

#[test]
fn debug_output_holds_no_secret() {
    let file = read(Cursor::new(PLAIN)).unwrap();
    let shown = format!("{file:?} {:?}", file.open(None).unwrap());
    assert!(!shown.contains("winner"));
    // The loose key, [5; 32], as a list of numbers.
    assert!(!shown.contains("5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5"));
}
