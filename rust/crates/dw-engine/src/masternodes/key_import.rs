//! Many keys at once (mn-engine §2.2): `import_keys` reads a list of
//! private keys, one a line, finds the masternode and the roles of each,
//! tracks the masternode and stores the key as `attach_key` would. A line
//! is `key` or `key:proTxHash`, the key a compressed WIF or 64 hex; a line
//! that starts with `#` and an empty one are skipped.
//!
//! A key's roles come from what the session can check: `voting` from the
//! synced list's voting key; `owner` and `payout` from the masternode's
//! owner identity on Platform (an enabled OWNER or TRANSFER key on the
//! key's hash160) or a ProTx a loaded wallet holds. A key that is none of
//! them is stored nowhere. Nothing here signs or moves funds, so the
//! Platform reads carry no rule-5 gate: every withdrawal reads the identity
//! again (MG-13 P4, P12).
//!
//! No refusal or result repeats a line, and a value that may be a key never
//! leaves the engine: a result names a ProTx hash only once it is a
//! masternode's, and a line of two 64-hex values, where either could be the
//! key, sends neither to Platform as an identity id (`settle`).

use std::collections::BTreeSet;
use std::sync::Arc;

use dashcore::{PubkeyHash, ScriptBuf};
use dpp::identity::accessors::IdentityGettersV0;
use dpp::identity::identity_public_key::accessors::v0::IdentityPublicKeyGettersV0;
use dpp::identity::{Identity, KeyType, Purpose};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use super::records::{AttachedKeyRole, KeyCheck};
use super::tracking::{Known, parse_secret};
use super::withdrawal::IdentityReads;
use super::{Masternodes, MasternodesError, display_hex, parse_pro_tx_hash};
use crate::EngineError;

/// The most keys one import takes.
pub const MAX_KEY_IMPORT_LINES: usize = 500;

/// Platform reads running at once.
const READS_AT_ONCE: usize = 6;

/// The most masternodes one key without a ProTx hash is stored for.
const MASTERNODES_PER_KEY: usize = 64;

const ROLES: [AttachedKeyRole; 3] = [
    AttachedKeyRole::Owner,
    AttachedKeyRole::Voting,
    AttachedKeyRole::Payout,
];

/// What became of one key for one masternode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum KeyImportResult {
    /// Stored for `roles`.
    Added,
    /// This key was stored for `roles` already.
    AlreadyAdded,
    /// Another key is stored for `roles`; none is replaced.
    KeyExists,
    /// Not `key` or `key:proTxHash` with a key of this network.
    Invalid,
    /// No masternode holds the key of a line with no ProTx hash.
    NotFound,
    /// The line's ProTx hash names no masternode the list, a loaded wallet
    /// or Platform knows. The row doesn't repeat it.
    UnknownMasternode,
    /// The masternode has no active owner, voting or payout key on it.
    NoRole,
    /// Platform or the list couldn't be read, so the key's role isn't
    /// known yet.
    Unavailable,
    /// The vault or app.sqlite refused the write.
    Failed,
}

/// One key's result for one masternode. A key with no ProTx hash that
/// several masternodes hold has a row for each.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeyImportLine {
    /// The line in the text, from 1.
    pub line: u32,
    /// The masternode, once it is known to be one; `None` otherwise, so a
    /// key written where the hash goes is never repeated.
    pub pro_tx_hash: Option<String>,
    pub result: KeyImportResult,
    /// The roles `result` speaks of.
    pub roles: Vec<AttachedKeyRole>,
    /// This import started tracking the masternode.
    pub tracked: bool,
}

/// One reading of a line: its key, the key's hash160, and its ProTx hash.
struct Reading {
    secret: Zeroizing<[u8; 32]>,
    id: [u8; 20],
    hash: Option<[u8; 32]>,
}

struct Line {
    line: u32,
    read: Reading,
    /// A line of two 64-hex values read the other way round: its second
    /// value the key, its first the hash.
    swapped: Option<Reading>,
    /// Nothing the session holds says which of the two values is the hash:
    /// only Platform's key index may confirm it ([`settle`]).
    unsettled: bool,
}

impl Reading {
    fn of(key: &str, hash: Option<&str>, network: dashcore::Network) -> Option<Self> {
        let (secret, id) = parse_secret(key, network).ok()?;
        let hash = match hash {
            Some(hash) => Some(parse_pro_tx_hash(hash).ok()?),
            None => None,
        };
        Some(Self { secret, id, hash })
    }
}

/// `key` or `key:proTxHash`; the two may also be parted by a comma, a
/// semicolon or blanks, and a hash may come first. Two 64-hex values read
/// as the key, then the hash, with the other order kept beside it.
fn parse_line(raw: &str, network: dashcore::Network) -> Option<(Reading, Option<Reading>)> {
    let mut parts = raw
        .split(|c: char| matches!(c, ':' | ',' | ';') || c.is_whitespace())
        .filter(|part| !part.is_empty());
    let (first, second) = (parts.next()?, parts.next());
    if parts.next().is_some() {
        return None;
    }
    let Some(second) = second else {
        return Some((Reading::of(first, None, network)?, None));
    };
    let as_written = Reading::of(first, Some(second), network);
    let swapped = Reading::of(second, Some(first), network);
    match (as_written, swapped) {
        (Some(read), swapped) => Some((read, swapped)),
        (None, Some(read)) => Some((read, None)),
        (None, None) => None,
    }
}

/// Which of a two-hex line's values is the hash, from what the session
/// holds: a masternode of the list, of a loaded wallet or tracked. When
/// neither is one the line stays as written and `unsettled`: its second
/// value may be the key, so it is sent nowhere until Platform's key index
/// names it as the identity of the first ([`candidates`]).
fn settle(line: &mut Line, known: &Known, tracked: &BTreeSet<[u8; 32]>) {
    let local = |hash: &Option<[u8; 32]>| {
        hash.as_ref().is_some_and(|hash| {
            tracked.contains(hash)
                || known.list.entry(hash).is_some()
                || known.owned(hash).is_some()
        })
    };
    let Some(swapped) = line.swapped.take() else {
        return;
    };
    if local(&line.read.hash) {
        return;
    }
    if local(&swapped.hash) {
        line.read = swapped;
    } else {
        line.unsettled = true;
    }
}

/// The text's keys in line order, and the lines that are none.
fn parse(
    text: &str,
    network: dashcore::Network,
) -> Result<(Vec<Line>, Vec<KeyImportLine>), EngineError> {
    let (mut lines, mut invalid) = (Vec::new(), Vec::new());
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    for (n, raw) in text.lines().enumerate() {
        let raw = raw.trim();
        if raw.is_empty() || raw.starts_with('#') {
            continue;
        }
        if lines.len() + invalid.len() == MAX_KEY_IMPORT_LINES {
            return Err(EngineError::InvalidArgument(format!(
                "one import takes at most {MAX_KEY_IMPORT_LINES} keys"
            )));
        }
        let line = u32::try_from(n + 1).unwrap_or(u32::MAX);
        match parse_line(raw, network) {
            Some((read, swapped)) => lines.push(Line {
                line,
                read,
                swapped,
                unsettled: false,
            }),
            None => invalid.push(row(line, None, KeyImportResult::Invalid)),
        }
    }
    if lines.is_empty() && invalid.is_empty() {
        return Err(EngineError::InvalidArgument("no key to import".into()));
    }
    Ok((lines, invalid))
}

fn row(line: u32, hash: Option<&[u8; 32]>, result: KeyImportResult) -> KeyImportLine {
    KeyImportLine {
        line,
        pro_tx_hash: hash.map(display_hex),
        result,
        roles: Vec::new(),
        tracked: false,
    }
}

/// A masternode a key may belong to, with its owner identity as Platform
/// answered: `None` when it wasn't read.
struct Candidate {
    hash: [u8; 32],
    identity: Option<Option<Identity>>,
}

/// An enabled ECDSA_HASH160 key of `purpose` on `id` (MG-13 P2's selector).
fn on_platform(identity: Option<&Identity>, purpose: Purpose, id: &[u8; 20]) -> bool {
    identity.is_some_and(|identity| {
        (identity.public_keys().values()).any(|k| {
            k.purpose() == purpose
                && k.key_type() == KeyType::ECDSA_HASH160
                && !k.is_disabled()
                && k.data().as_slice() == id.as_slice()
        })
    })
}

/// Only a masternode's owner identity has an OWNER key.
fn is_owner_identity(identity: &Identity) -> bool {
    (identity.public_keys().values()).any(|k| k.purpose() == Purpose::OWNER)
}

fn wire_hash(identity: &Identity) -> [u8; 32] {
    let mut hash = identity.id().to_buffer();
    hash.reverse();
    hash
}

/// What to do with a key for one masternode.
#[derive(Debug, PartialEq, Eq)]
enum Plan {
    Store(Vec<AttachedKeyRole>),
    /// Nothing is stored. `masternode`: the hash is a masternode's, so the
    /// row may name it.
    Result {
        result: KeyImportResult,
        masternode: bool,
    },
}

/// The roles the key `id` has on `candidate` (module doc). A ProTx a loaded
/// wallet holds overrules Platform on the owner key, which never changes.
fn plan(known: &Known, tracked: bool, id: &[u8; 20], candidate: &Candidate) -> Plan {
    let references = known.references(&candidate.hash);
    let identity = candidate.identity.as_ref().and_then(Option::as_ref);
    let roles: Vec<AttachedKeyRole> = ROLES
        .into_iter()
        .filter(|role| {
            let check = references.check(*role, *id);
            match role {
                AttachedKeyRole::Voting => check == KeyCheck::Matched,
                AttachedKeyRole::Owner => {
                    check == KeyCheck::Matched
                        || (check == KeyCheck::Unchecked
                            && on_platform(identity, Purpose::OWNER, id))
                }
                AttachedKeyRole::Payout => {
                    check == KeyCheck::Matched || on_platform(identity, Purpose::TRANSFER, id)
                }
            }
        })
        .collect();
    let masternode = tracked
        || known.list.entry(&candidate.hash).is_some()
        || known.owned(&candidate.hash).is_some()
        || identity.is_some_and(is_owner_identity);
    if !roles.is_empty() && masternode {
        return Plan::Store(roles);
    }
    let result = match candidate.identity {
        None => KeyImportResult::Unavailable,
        Some(_) if !known.list.synced => KeyImportResult::Unavailable,
        Some(_) if masternode => KeyImportResult::NoRole,
        Some(_) => KeyImportResult::UnknownMasternode,
    };
    Plan::Result { result, masternode }
}

/// The masternodes `line`'s key may belong to: the one it names, or every
/// one whose listed voting key, held ProTx or Platform identity has it.
/// `Err`: none found, and why.
async fn candidates(
    reads: Option<&IdentityReads>,
    known: &Known,
    line: &Line,
) -> Result<Vec<Candidate>, KeyImportResult> {
    let read = |hash: [u8; 32]| async move {
        let identity = match reads {
            Some(reads) => reads.identity(&hash).await.ok(),
            None => None,
        };
        Candidate { hash, identity }
    };
    let id = line.read.id;
    let holders = || async move {
        match reads {
            Some(reads) => reads.holding(id).await.ok(),
            None => None,
        }
    };
    let held = |identity: &Identity| Candidate {
        hash: wire_hash(identity),
        identity: Some(Some(identity.clone())),
    };
    if let Some(hash) = line.read.hash {
        if !line.unsettled {
            return Ok(vec![read(hash).await]);
        }
        // Neither value is known to be the hash: Platform is asked only for
        // the identities holding the first value's public key hash, and
        // the second counts as the hash once one of them has it as its id.
        let Some(holders) = holders().await else {
            return Err(KeyImportResult::Unavailable);
        };
        return (holders.iter().map(held))
            .find(|candidate| candidate.hash == hash)
            .map(|candidate| vec![candidate])
            .ok_or(KeyImportResult::UnknownMasternode);
    }
    let pays = ScriptBuf::new_p2pkh(&PubkeyHash::from_byte_array(id));
    let mut local: Vec<[u8; 32]> = (known.list.entries.iter())
        .filter(|e| e.voting_key_id == id)
        .map(|e| e.pro_tx_hash)
        .chain(
            (known.owned.iter())
                .filter(|o| {
                    o.record.owner_key_hash == Some(id)
                        || o.record.payout_script.as_deref() == Some(pays.as_bytes())
                })
                .map(|o| o.record.pro_tx_hash),
        )
        .collect();
    local.sort_unstable();
    local.dedup();
    let holders = holders().await;
    let mut found: Vec<Candidate> = holders.iter().flatten().map(held).collect();
    for hash in local {
        if found.len() == MASTERNODES_PER_KEY {
            break;
        }
        if !found.iter().any(|c| c.hash == hash) {
            found.push(read(hash).await);
        }
    }
    found.truncate(MASTERNODES_PER_KEY);
    if !found.is_empty() {
        return Ok(found);
    }
    Err(if holders.is_none() || !known.list.synced {
        KeyImportResult::Unavailable
    } else {
        KeyImportResult::NotFound
    })
}

impl Masternodes {
    /// Stores every key of `text` it can place (module doc): one key a
    /// line, `key` or `key:proTxHash`, [`MAX_KEY_IMPORT_LINES`] at most. A
    /// key with a ProTx hash goes to that masternode; one without goes to
    /// every masternode whose listed voting key, Platform owner identity or
    /// held ProTx has it. The masternode is tracked first when it isn't: one
    /// of the synced list, of a loaded wallet, or one Platform keeps an
    /// owner identity for (a masternode that left the list keeps its
    /// credits). A key is never stored over another (`key_exists`), and
    /// storing the same key again changes nothing. Needs an unlocked vault;
    /// no grant. Returns a row per key and masternode, in line order.
    pub async fn import_keys(
        &self,
        text: Zeroizing<String>,
    ) -> Result<Vec<KeyImportLine>, MasternodesError> {
        let (mut lines, mut rows) = parse(&text, self.session.network.core_network())?;
        drop(text);
        self.require_full_vault()?;
        let (known, reads, mut tracked) = self
            .op(|session| async move {
                let known = Known::read(&session).await?;
                let tracked = session.manager()?.tracked_masternode_hashes();
                Ok((Arc::new(known), session.mn_identity_reads().ok(), tracked))
            })
            .await?;
        for line in &mut lines {
            settle(line, &known, &tracked);
        }
        // The reads run outside the guard: a slow DAPI call must not hold a
        // session close back.
        let found = {
            let known = Arc::clone(&known);
            (self.session)
                .on_runtime(async move {
                    let reads = reads.as_ref();
                    let known = &*known;
                    let found = futures_util::stream::iter(lines)
                        .map(|line| async move {
                            let found = candidates(reads, known, &line).await;
                            (line, found)
                        })
                        .buffered(READS_AT_ONCE)
                        .collect::<Vec<_>>()
                        .await;
                    Ok(found)
                })
                .await?
        };
        let _mutation = self.session.masternodes.mutation().await;
        tracked.extend(self.session.manager()?.tracked_masternode_hashes());
        let mut changed = false;
        for (line, found) in found {
            let found = match found {
                Ok(found) => found,
                Err(result) => {
                    rows.push(row(line.line, None, result));
                    continue;
                }
            };
            for candidate in found {
                let hash = candidate.hash;
                let roles = match plan(&known, tracked.contains(&hash), &line.read.id, &candidate) {
                    Plan::Store(roles) => roles,
                    Plan::Result { result, masternode } => {
                        // A key with no hash found nothing that is a masternode's.
                        let result = match result {
                            KeyImportResult::UnknownMasternode if line.read.hash.is_none() => {
                                KeyImportResult::NotFound
                            }
                            result => result,
                        };
                        rows.push(row(line.line, masternode.then_some(&hash), result));
                        continue;
                    }
                };
                let stored = self.store(&line, hash, roles).await;
                tracked.insert(hash);
                changed |= stored.tracked || stored.result == KeyImportResult::Added;
                rows.push(stored);
            }
        }
        if changed {
            self.session.masternodes.local_change();
        }
        rows.sort_by(|a, b| (a.line, &a.pro_tx_hash).cmp(&(b.line, &b.pro_tx_hash)));
        Ok(rows)
    }

    /// Tracks `hash` if it isn't, then stores `line`'s key for each of
    /// `roles` no key is stored for. The caller holds the mutation.
    async fn store(
        &self,
        line: &Line,
        hash: [u8; 32],
        roles: Vec<AttachedKeyRole>,
    ) -> KeyImportLine {
        let mut stored = row(line.line, Some(&hash), KeyImportResult::Failed);
        match self.track_unlisted(hash).await {
            Ok(tracked) => stored.tracked = tracked,
            Err(e) => {
                tracing::warn!(code = e.code(), "a key import could not track a masternode");
                return stored;
            }
        }
        let (mut added, mut already, mut exists, mut failed) = (vec![], vec![], vec![], false);
        for role in roles {
            let held = self
                .session
                .vault_op(move |v| v.masternode_key_id(&hash, role.vault_name()))
                .await;
            match held {
                Ok(Some(held)) if held == line.read.id => already.push(role),
                Ok(Some(_)) => exists.push(role),
                Ok(None) => {
                    let secret = Zeroizing::new(*line.read.secret);
                    let written = match self.refuse_attached(hash, role).await {
                        Ok(()) => self.write_key(hash, role, secret, line.read.id).await,
                        Err(e) => Err(e),
                    };
                    match written {
                        Ok(()) => added.push(role),
                        Err(MasternodesError::KeyExists { .. }) => exists.push(role),
                        Err(e) => {
                            tracing::warn!(code = e.code(), "a key import could not store a key");
                            failed = true;
                        }
                    }
                }
                Err(e) => {
                    tracing::warn!(error = %e, "a key import could not read an attached key");
                    failed = true;
                }
            }
        }
        (stored.result, stored.roles) = if !added.is_empty() {
            (KeyImportResult::Added, added)
        } else if failed {
            (KeyImportResult::Failed, Vec::new())
        } else if !exists.is_empty() {
            (KeyImportResult::KeyExists, exists)
        } else {
            (KeyImportResult::AlreadyAdded, already)
        };
        stored
    }
}

#[cfg(test)]
#[path = "key_import_tests.rs"]
mod tests;
