//! Android's `wallet-protobuf` and `key-backup-protobuf`: bitcoinj's `Wallet` message.
//!
//! The file is read once, front to back, and only its keys and scrypt parameters are kept: a
//! wallet's transactions can make it tens of megabytes, which dashj reads into about eight
//! times as much memory. [`read`] needs a window and what it returns, whatever the file's size.

use std::io::{Read, Seek};

use crate::crypt::{SEED_LEN, ScryptParams, WalletKey, phrase_gives_seed};
use crate::wire::{Fields, Kind, Stream};
use crate::{LegacyError, Network, Secret};

/// Longest `Key` message read. dashj's largest, a phrase with its seed, is under 1 KiB.
const MAX_KEY: usize = 16 * 1024;
/// Most entries that hold a phrase. dashj writes one per key chain, all of the same seed.
const MAX_PHRASES: usize = 64;
/// Most loose keys kept; the rest are counted.
pub const MAX_LOOSE: usize = 10_000;

/// A secret as the file holds it.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Item {
    Plain(Secret),
    Sealed { iv: [u8; 16], data: Vec<u8> },
}

impl Item {
    fn open(&self, key: Option<&WalletKey>) -> Option<Secret> {
        match self {
            Self::Plain(secret) => Some(secret.clone()),
            Self::Sealed { iv, data } => key?.open(iv, data),
        }
    }
}

#[derive(Debug, Clone)]
struct PhraseItem {
    phrase: Item,
    seed: Option<Item>,
}

#[derive(Debug, Clone)]
struct LooseItem {
    secret: Item,
    public_key: Vec<u8>,
}

/// Which account an [`AccountKey`] is of.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Account {
    /// `m/44'/5'/0'`, or `m/44'/1'/0'` on testnet.
    Bip44,
    /// `m/0'`.
    Bip32,
}

/// An account's extended public key. The file holds it unencrypted, so it tells which wallet the
/// file is of before anything is opened, and checks our own derivation after.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccountKey {
    pub account: Account,
    pub public_key: [u8; 33],
    pub chain_code: [u8; 32],
}

/// A wallet file, its secrets still as the file holds them.
#[derive(Debug, Clone)]
pub struct WalletFile {
    pub network: Network,
    /// `None` for a wallet that was never encrypted (before 7.0).
    pub encryption: Option<ScryptParams>,
    phrases: Vec<PhraseItem>,
    loose: Vec<LooseItem>,
    /// One for each key chain: both, in a wallet of 10.0 or later.
    pub accounts: Vec<AccountKey>,
    /// Keys with a public half only.
    pub watch_only: u64,
    /// Key entries that could not be read, or were over a limit.
    pub unreadable: u64,
}

/// The wallet's phrase.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Phrase {
    pub words: Secret,
    /// Whether the phrase gives the seed stored beside it. `None`: no seed is stored.
    pub gives_stored_seed: Option<bool>,
}

/// A private key that no phrase restores.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LooseKey {
    /// 32 bytes, not yet checked against `public_key`.
    pub secret: Secret,
    pub public_key: Vec<u8>,
}

/// A wallet file's secrets in the clear.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Opened {
    /// The distinct phrases: one, in every wallet the old app could make.
    pub phrases: Vec<Phrase>,
    pub loose: Vec<LooseKey>,
    /// [`WalletFile::unreadable`], and entries that did not open though others did.
    pub unreadable: u64,
}

/// Reads a wallet file. A cut or damaged file is an error: use the key backup then.
pub fn read(source: impl Read + Seek) -> Result<WalletFile, LegacyError> {
    let mut stream = Stream::new(source)?;
    let mut network = None;
    let mut parameters = None;
    let mut wallet = WalletFile {
        network: Network::Mainnet,
        encryption: None,
        phrases: Vec::new(),
        loose: Vec::new(),
        accounts: Vec::new(),
        watch_only: 0,
        unreadable: 0,
    };
    while let Some((number, kind)) = stream.tag()? {
        match (number, kind) {
            (1, _) => {
                let name = stream
                    .bytes(kind, 256)?
                    .ok_or(LegacyError::Malformed("network"))?;
                network = Some(match name.as_slice() {
                    b"org.darkcoin.production" => Network::Mainnet,
                    b"org.darkcoin.test" => Network::Testnet,
                    _ => return Err(LegacyError::Unsupported("network")),
                });
            }
            (3, Kind::Bytes) => match stream.bytes(kind, MAX_KEY)? {
                Some(message) => wallet.key(&message),
                None => wallet.unreadable += 1,
            },
            (6, _) => {
                parameters = Some(
                    stream
                        .bytes(kind, 4096)?
                        .ok_or(LegacyError::TooLarge("scrypt parameters"))?,
                );
            }
            _ => stream.skip(kind)?,
        }
    }
    wallet.network = network.ok_or(LegacyError::Malformed("no network"))?;
    wallet.encryption = parameters.map(|p| scrypt_params(&p)).transpose()?;
    Ok(wallet)
}

fn scrypt_params(message: &[u8]) -> Result<ScryptParams, LegacyError> {
    let small = |v: u64| u32::try_from(v).map_err(|_| LegacyError::TooLarge("scrypt parameters"));
    let mut salt = Vec::new();
    // The message's own defaults.
    let (mut n, mut r, mut p) = (16384, 8, 1);
    for field in Fields::new(message) {
        match field? {
            (1, v) => salt = v.bytes()?.to_vec(),
            (2, v) => n = v.varint()?,
            (3, v) => r = small(v.varint()?)?,
            (4, v) => p = small(v.varint()?)?,
            _ => {}
        }
    }
    ScryptParams::new(salt, n, r, p)
}

fn sealed(message: &[u8]) -> Result<Item, LegacyError> {
    let (mut iv, mut data) = (None, Vec::new());
    for field in Fields::new(message) {
        match field? {
            (1, v) => iv = Some(v.bytes()?),
            (2, v) => data = v.bytes()?.to_vec(),
            _ => {}
        }
    }
    let iv = iv
        .and_then(|iv| iv.try_into().ok())
        .ok_or(LegacyError::Malformed("IV"))?;
    Ok(Item::Sealed { iv, data })
}

enum Entry {
    Phrase(PhraseItem),
    Loose(LooseItem),
    WatchOnly,
    Account(Account, u32, AccountKey),
    Derived,
}

/// `Key.Type`.
const PLAIN: u64 = 1;
const ENCRYPTED: u64 = 2;
const MNEMONIC: u64 = 3;
const DERIVED: u64 = 4;

fn entry(message: &[u8]) -> Result<Entry, LegacyError> {
    let mut kind = None;
    let (mut plain, mut encrypted) = (None, None);
    let (mut plain_seed, mut encrypted_seed) = (None, None);
    let mut public_key = Vec::new();
    let mut derived = None;
    for field in Fields::new(message) {
        match field? {
            (1, v) => kind = Some(v.varint()?),
            (2, v) => plain = Some(v.bytes()?),
            (3, v) => public_key = v.bytes()?.to_vec(),
            (6, v) => encrypted = Some(v.bytes()?),
            (7, v) => derived = Some(v.bytes()?),
            (8, v) => plain_seed = Some(v.bytes()?),
            (9, v) => encrypted_seed = Some(v.bytes()?),
            _ => {}
        }
    }
    let item = |plain: Option<&[u8]>, encrypted: Option<&[u8]>| match (encrypted, plain) {
        (Some(message), _) => sealed(message).map(Some),
        (None, plain) => Ok(plain.map(|p| Item::Plain(Secret::new(p.to_vec())))),
    };
    Ok(match kind.ok_or(LegacyError::Malformed("key type"))? {
        MNEMONIC => Entry::Phrase(PhraseItem {
            phrase: item(plain, encrypted)?
                .ok_or(LegacyError::Unsupported("seed without words"))?,
            seed: item(plain_seed, encrypted_seed)?,
        }),
        PLAIN | ENCRYPTED => match item(plain, encrypted)? {
            Some(secret) => Entry::Loose(LooseItem {
                secret,
                public_key,
            }),
            None => Entry::WatchOnly,
        },
        DERIVED => account(&public_key, derived.unwrap_or_default())?,
        _ => return Err(LegacyError::Malformed("key type")),
    })
}

const HARDENED: u32 = 1 << 31;

/// A key of a chain: kept only when it is one of the two accounts'.
fn account(public_key: &[u8], detail: &[u8]) -> Result<Entry, LegacyError> {
    let mut chain_code = None;
    let mut path = Vec::new();
    for field in Fields::new(detail) {
        match field? {
            (1, v) => chain_code = Some(v.bytes()?),
            // An account's path has three steps; a longer one is an address's.
            (2, v) if path.len() < 4 => {
                path.push(u32::try_from(v.varint()?).map_err(|_| LegacyError::Malformed("path"))?);
            }
            _ => {}
        }
    }
    const PURPOSE: u32 = 44 | HARDENED;
    let (account, coin) = match path[..] {
        [PURPOSE, coin, HARDENED] => (Account::Bip44, coin),
        [HARDENED] => (Account::Bip32, 0),
        _ => return Ok(Entry::Derived),
    };
    let key = (public_key.try_into().ok())
        .zip(chain_code.and_then(|c| c.try_into().ok()))
        .ok_or(LegacyError::Malformed("account key"))?;
    let (public_key, chain_code) = key;
    Ok(Entry::Account(
        account,
        coin,
        AccountKey {
            account,
            public_key,
            chain_code,
        },
    ))
}

impl WalletFile {
    fn key(&mut self, message: &[u8]) {
        match entry(message) {
            Ok(Entry::Phrase(p)) if self.phrases.len() < MAX_PHRASES => self.phrases.push(p),
            Ok(Entry::Loose(k)) if self.loose.len() < MAX_LOOSE => self.loose.push(k),
            Ok(Entry::WatchOnly) => self.watch_only += 1,
            // Coin types: 5 Dash, 1 every test network. Another one is no account of ours.
            Ok(Entry::Account(kind, coin, key))
                if kind == Account::Bip32 || matches!(coin ^ HARDENED, 1 | 5) =>
            {
                if self.accounts.len() < MAX_PHRASES && !self.accounts.contains(&key) {
                    self.accounts.push(key);
                }
            }
            Ok(Entry::Account(..) | Entry::Derived) => {}
            Ok(Entry::Phrase(_) | Entry::Loose(_)) | Err(_) => self.unreadable += 1,
        }
    }

    pub fn has_phrase(&self) -> bool {
        !self.phrases.is_empty()
    }

    pub fn loose_keys(&self) -> usize {
        self.loose.len()
    }

    /// Opens every secret. [`LegacyError::WrongKey`] when none opens, so a wrong password or a
    /// missing `key` is never a wallet with nothing in it.
    pub fn open(&self, key: Option<&WalletKey>) -> Result<Opened, LegacyError> {
        let mut out = Opened {
            phrases: Vec::new(),
            loose: Vec::new(),
            unreadable: self.unreadable,
        };
        for item in &self.phrases {
            let Some(words) = item.phrase.open(key).filter(looks_like_a_phrase) else {
                out.unreadable += 1;
                continue;
            };
            let seed = match &item.seed {
                None => None,
                // A seed that does not open is one the phrase was not shown to give.
                Some(seed) => Some(
                    seed.open(key)
                        .filter(|s| s.expose().len() == SEED_LEN)
                        .unwrap_or_else(|| Secret::new(Vec::new())),
                ),
            };
            let known = out.phrases.iter_mut().find(|p| p.words == words);
            match known {
                Some(known) => known.merge(&words, seed.as_ref()),
                None => {
                    let gives = seed.as_ref().map(|s| gives_seed(&words, s));
                    out.phrases.push(Phrase {
                        words,
                        gives_stored_seed: gives,
                    });
                }
            }
        }
        for item in &self.loose {
            match item.secret.open(key).filter(|s| s.expose().len() == 32) {
                Some(secret) => out.loose.push(LooseKey {
                    secret,
                    public_key: item.public_key.clone(),
                }),
                None => out.unreadable += 1,
            }
        }
        if out.phrases.is_empty()
            && out.loose.is_empty()
            && !(self.phrases.is_empty() && self.loose.is_empty())
        {
            return Err(LegacyError::WrongKey);
        }
        Ok(out)
    }
}

impl Phrase {
    /// The same phrase from another key chain: a doubt stays one.
    fn merge(&mut self, words: &Secret, seed: Option<&Secret>) {
        if let Some(seed) = seed
            && self.gives_stored_seed != Some(false)
        {
            self.gives_stored_seed = Some(gives_seed(words, seed));
        }
    }
}

fn gives_seed(words: &Secret, seed: &Secret) -> bool {
    words
        .text()
        .is_some_and(|words| phrase_gives_seed(words, seed.expose()))
}

/// A wrong key can pass the padding check; it does not then spell words. The checksum is the
/// importer's to check.
fn looks_like_a_phrase(text: &Secret) -> bool {
    let Some(text) = text.text() else {
        return false;
    };
    let words = text.split(' ');
    matches!(words.clone().count(), 12 | 15 | 18 | 21 | 24)
        && words
            .into_iter()
            .all(|w| !w.is_empty() && w.chars().all(char::is_alphabetic))
}
