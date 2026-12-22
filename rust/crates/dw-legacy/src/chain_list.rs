//! DashSync's list of the wallets a chain has (`CHAIN_WALLETS_KEY_<chain>`), and what it says
//! about a phrase in the keychain.
//!
//! A Reset in the old app took a wallet's id off this list and left its phrase behind. So a
//! phrase no list names was given up by its owner, and a list that can't be read is never an
//! empty one (the official app's `DASHSYNC_KEY_MIGRATION.md`).
//!
//! The value is an `NSKeyedArchiver` binary property list holding an array of strings. Only that
//! is read: object by object through the offset table, never following a reference found in a
//! string or an array of arrays, so a crafted list can neither recurse nor grow.

use std::collections::{BTreeMap, BTreeSet};

use crate::{LegacyError, Network};

const BAD: LegacyError = LegacyError::Malformed("wallet list");
const MAX_BYTES: usize = 64 * 1024;
const MAX_WALLETS: usize = 1024;
const MAX_ID: usize = 256;

/// The chain names of the two networks: the first 7 hex digits of the genesis hash, as DashSync
/// stores it.
pub fn network(chain: &str) -> Option<Network> {
    match chain {
        "b67a40f" => Some(Network::Mainnet),
        "2cbcf83" => Some(Network::Testnet),
        _ => None,
    }
}

/// The wallet ids of an archived list.
pub fn decode(archive: &[u8]) -> Result<Vec<String>, LegacyError> {
    if archive.len() > MAX_BYTES {
        return Err(LegacyError::TooLarge("wallet list"));
    }
    let list = Plist::open(archive)?;
    let root = list.dict(list.top)?;
    let archiver = list.string(root.get(&list, "$archiver")?)?;
    if archiver != "NSKeyedArchiver" {
        return Err(BAD);
    }
    let objects = list.array(root.get(&list, "$objects")?)?;
    let object = |uid: u64| {
        let at = usize::try_from(uid).map_err(|_| BAD)?;
        objects.at(&list, at).ok_or(BAD)
    };
    let array = list.dict(root.get(&list, "$top")?)?.get(&list, "root")?;
    let array = list.dict(object(list.uid(array)?)?)?;
    let class = list.dict(object(list.uid(array.get(&list, "$class")?)?)?)?;
    let class = list.string(class.get(&list, "$classname")?)?;
    if class != "NSMutableArray" && class != "NSArray" {
        return Err(BAD);
    }
    let items = list.array(array.get(&list, "NS.objects")?)?;
    if items.count > MAX_WALLETS {
        return Err(LegacyError::TooLarge("wallet list"));
    }
    (0..items.count)
        .map(|i| list.string(object(list.uid(items.at(&list, i).ok_or(BAD)?)?)?))
        .collect()
}

/// A binary property list, read in place.
struct Plist<'a> {
    bytes: &'a [u8],
    offsets: &'a [u8],
    offset_size: usize,
    ref_size: usize,
    top: usize,
}

/// `count` references, one after another.
#[derive(Clone, Copy)]
struct Refs<'a> {
    bytes: &'a [u8],
    count: usize,
}

struct Dict<'a> {
    keys: Refs<'a>,
    values: Refs<'a>,
}

fn big_endian(bytes: &[u8]) -> Option<u64> {
    (bytes.len() <= 8).then(|| bytes.iter().fold(0, |n, &b| n << 8 | u64::from(b)))
}

impl<'a> Plist<'a> {
    fn open(bytes: &'a [u8]) -> Result<Self, LegacyError> {
        let body = bytes.strip_prefix(b"bplist00").ok_or(BAD)?;
        let trailer = body.last_chunk::<32>().ok_or(BAD)?;
        let end = bytes.len() - trailer.len();
        let number = |at: usize| {
            big_endian(&trailer[at..at + 8])
                .and_then(|n| usize::try_from(n).ok())
                .ok_or(BAD)
        };
        let (offset_size, ref_size) = (usize::from(trailer[6]), usize::from(trailer[7]));
        let (count, top, table) = (number(8)?, number(16)?, number(24)?);
        if !(1..=8).contains(&offset_size) || !(1..=8).contains(&ref_size) {
            return Err(BAD);
        }
        let size = count.checked_mul(offset_size).ok_or(BAD)?;
        let offsets = (bytes.get(table..end))
            .and_then(|t| t.get(..size))
            .ok_or(BAD)?;
        Ok(Self {
            bytes: &bytes[..end],
            offsets,
            offset_size,
            ref_size,
            top,
        })
    }

    /// An object: its type, its length and the bytes from its content on.
    fn object(&self, index: usize) -> Result<(u8, usize, &'a [u8]), LegacyError> {
        let at = index.checked_mul(self.offset_size).ok_or(BAD)?;
        let end = at.checked_add(self.offset_size).ok_or(BAD)?;
        let offset = big_endian(self.offsets.get(at..end).ok_or(BAD)?).ok_or(BAD)?;
        let offset = usize::try_from(offset).map_err(|_| BAD)?;
        let (&marker, rest) = (self.bytes.get(offset..))
            .and_then(<[u8]>::split_first)
            .ok_or(BAD)?;
        let (kind, len) = (marker >> 4, usize::from(marker & 0x0f));
        // A UID's low half is its size less one, never a length to come.
        if len < 0x0f || kind == UID {
            return Ok((kind, len, rest));
        }
        let (&size, rest) = rest.split_first().ok_or(BAD)?;
        if size >> 4 != 1 || size & 0x0f > 3 {
            return Err(BAD);
        }
        let (len, rest) = rest.split_at_checked(1 << (size & 0x0f)).ok_or(BAD)?;
        let len = big_endian(len)
            .and_then(|n| usize::try_from(n).ok())
            .ok_or(BAD)?;
        Ok((kind, len, rest))
    }

    fn string(&self, index: usize) -> Result<String, LegacyError> {
        let (kind, len, rest) = self.object(index)?;
        if len > MAX_ID {
            return Err(BAD);
        }
        match kind {
            ASCII => {
                let text = rest.get(..len).filter(|t| t.is_ascii()).ok_or(BAD)?;
                Ok(text.iter().map(|&b| char::from(b)).collect())
            }
            UTF16 => {
                let units: Vec<u16> = (rest.get(..len * 2).ok_or(BAD)?)
                    .chunks_exact(2)
                    .map(|b| u16::from_be_bytes([b[0], b[1]]))
                    .collect();
                String::from_utf16(&units).map_err(|_| BAD)
            }
            _ => Err(BAD),
        }
    }

    fn uid(&self, index: usize) -> Result<u64, LegacyError> {
        match self.object(index)? {
            (UID, len, rest) => rest.get(..=len).and_then(big_endian).ok_or(BAD),
            _ => Err(BAD),
        }
    }

    fn refs(&self, bytes: &'a [u8], count: usize) -> Result<Refs<'a>, LegacyError> {
        let size = count.checked_mul(self.ref_size).ok_or(BAD)?;
        let bytes = bytes.get(..size).ok_or(BAD)?;
        Ok(Refs { bytes, count })
    }

    fn array(&self, index: usize) -> Result<Refs<'a>, LegacyError> {
        match self.object(index)? {
            (ARRAY, count, rest) => self.refs(rest, count),
            _ => Err(BAD),
        }
    }

    fn dict(&self, index: usize) -> Result<Dict<'a>, LegacyError> {
        match self.object(index)? {
            // An archive's dictionaries have a handful of keys each.
            (DICT, count @ 0..=64, rest) => {
                let keys = self.refs(rest, count)?;
                let values = self.refs(&rest[keys.bytes.len()..], count)?;
                Ok(Dict { keys, values })
            }
            _ => Err(BAD),
        }
    }
}

const ASCII: u8 = 0x5;
const UTF16: u8 = 0x6;
const UID: u8 = 0x8;
const ARRAY: u8 = 0xa;
const DICT: u8 = 0xd;

impl Refs<'_> {
    fn at(&self, list: &Plist<'_>, i: usize) -> Option<usize> {
        if i >= self.count {
            return None;
        }
        let at = i * list.ref_size;
        big_endian(&self.bytes[at..at + list.ref_size])?
            .try_into()
            .ok()
    }
}

impl Dict<'_> {
    fn get(&self, list: &Plist<'_>, name: &str) -> Result<usize, LegacyError> {
        for i in 0..self.keys.count {
            let key = self.keys.at(list, i).ok_or(BAD)?;
            if list.string(key).is_ok_and(|k| k == name) {
                return self.values.at(list, i).ok_or(BAD);
            }
        }
        Err(BAD)
    }
}

/// Every chain list in the keychain, as it was read.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ChainLists {
    lists: BTreeMap<String, BTreeSet<String>>,
    unreadable: bool,
}

/// What the lists say about a DashSync phrase.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Standing {
    /// A wallet of these networks (one or both).
    Listed(Vec<Network>),
    /// Only on a chain that is neither (a devnet).
    OtherChain,
    /// Every list was read and none names it: its owner reset it.
    Reset,
    /// A list that could name it was not read, or there is no list at all.
    Unknown,
}

impl ChainLists {
    /// Adds the list of `chain`; `None`: the keychain did not give its value.
    pub fn add(&mut self, chain: &str, archive: Option<&[u8]>) {
        match archive.map(decode) {
            Some(Ok(ids)) => {
                self.lists
                    .insert(chain.to_owned(), ids.into_iter().collect());
            }
            _ => self.unreadable = true,
        }
    }

    pub fn standing(&self, id: &str) -> Standing {
        let chains: Vec<&str> = (self.lists.iter())
            .filter(|(_, ids)| ids.contains(id))
            .map(|(chain, _)| chain.as_str())
            .collect();
        let networks: Vec<Network> = chains.iter().filter_map(|c| network(c)).collect();
        if !networks.is_empty() {
            Standing::Listed(networks)
        } else if self.unreadable || self.lists.is_empty() {
            Standing::Unknown
        } else if chains.is_empty() {
            Standing::Reset
        } else {
            Standing::OtherChain
        }
    }
}
