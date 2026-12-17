//! `import_keys`' reading of a text and of each key's roles (`key_import.rs`).
//! The call on a real session is `withdrawal/tests/key_import.rs`, beside the
//! scripted Platform it reads.

use dashcore::ecdsa::EcdsaSecretKey;
use dpp::identity::identity_public_key::accessors::v0::IdentityPublicKeySettersV0;
use dpp::identity::identity_public_key::v0::IdentityPublicKeyV0;
use dpp::identity::v0::IdentityV0;
use dpp::identity::{IdentityPublicKey, SecurityLevel};
use dpp::prelude::Identifier;
use platform_wallet::masternode::MasternodeListSummary;

use super::*;
use crate::masternodes::follow::ListView;
use std::collections::BTreeSet;

const NET: dashcore::Network = dashcore::Network::Regtest;
const HASH: [u8; 32] = [0x21; 32];
const ID: [u8; 20] = [0x44; 20];

fn hex_key(byte: u8) -> String {
    hex::encode([byte; 32])
}

fn wif(byte: u8) -> String {
    dashcore::PrivateKey::new(EcdsaSecretKey::from_bytes(&[byte; 32]).unwrap(), NET).to_wif()
}

fn key(id: u32, purpose: Purpose, key_type: KeyType, data: &[u8; 20]) -> IdentityPublicKey {
    IdentityPublicKey::V0(IdentityPublicKeyV0 {
        id,
        purpose,
        security_level: SecurityLevel::CRITICAL,
        contract_bounds: None,
        key_type,
        read_only: true,
        data: data.to_vec().into(),
        disabled_at: None,
    })
}

fn identity(hash: &[u8; 32], keys: Vec<IdentityPublicKey>) -> Identity {
    let mut id = *hash;
    id.reverse();
    Identity::V0(IdentityV0 {
        id: Identifier::from(id),
        public_keys: keys.into_iter().map(|k| (k.id(), k)).collect(),
        balance: 0,
        revision: 0,
    })
}

fn listed(hash: [u8; 32], voting: [u8; 20]) -> MasternodeListSummary {
    MasternodeListSummary {
        pro_tx_hash: hash,
        service_address: None,
        platform_http_port: None,
        operator_public_key: [1; 48],
        voting_key_id: voting,
        platform_node_id: None,
        is_valid: true,
        is_evonode: true,
        has_extended_net_info: false,
        service_addresses: Vec::new(),
        operator_key_is_legacy: false,
    }
}

fn synced(entries: Vec<MasternodeListSummary>) -> Known {
    Known::of(ListView {
        synced: true,
        height: Some(1),
        entries,
    })
}

fn read(identity: Option<Identity>) -> Candidate {
    Candidate {
        hash: HASH,
        identity: Some(identity),
    }
}

/// Nothing stored for a masternode, whose row may name it.
fn nothing(result: KeyImportResult) -> Plan {
    Plan::Result {
        result,
        masternode: true,
    }
}

/// Nothing stored, and the row names no hash.
fn unnamed(result: KeyImportResult) -> Plan {
    Plan::Result {
        result,
        masternode: false,
    }
}

fn results(rows: &[KeyImportLine]) -> Vec<(u32, KeyImportResult)> {
    rows.iter().map(|r| (r.line, r.result)).collect()
}

#[test]
fn a_text_is_one_key_a_line_with_comments_and_blank_lines_skipped() {
    let hash = display_hex(&HASH);
    let text = format!(
        "\u{feff}# my evonodes\r\n{}\r\n\r\n  {}:{hash}  \n#{}\nnot a key\n{}:{hash}:extra\n{}",
        hex_key(1),
        wif(2),
        hex_key(3),
        hex_key(4),
        hex_key(5).to_uppercase(),
    );
    let (lines, invalid) = parse(&text, NET).ok().unwrap();
    let read: Vec<_> = (lines.iter())
        .map(|l| (l.line, l.read.secret[0], l.read.hash))
        .collect();
    assert_eq!(read, [(2, 1, None), (4, 2, Some(HASH)), (8, 5, None)]);
    assert_eq!(
        results(&invalid),
        [(6, KeyImportResult::Invalid), (7, KeyImportResult::Invalid)]
    );
    assert!(invalid.iter().all(|r| r.pro_tx_hash.is_none()));
}

#[test]
fn a_line_takes_its_hash_after_or_before_the_key_and_other_separators() {
    let hash = display_hex(&HASH);
    for line in [
        format!("{}:{hash}", wif(2)),
        format!("{hash}:{}", wif(2)),
        format!("{} {hash}", wif(2)),
        format!("{},{hash}", wif(2)),
        format!("{};\t{hash}", wif(2)),
    ] {
        let (read, swapped) = parse_line(&line, NET).unwrap();
        assert_eq!((read.secret[0], read.hash), (2, Some(HASH)), "{line}");
        assert!(swapped.is_none(), "a WIF is the key");
    }
    // Two 64-hex values: the key, then the hash, as the tools that write
    // these files put them, with the other order kept beside it.
    let (read, swapped) = parse_line(&format!("{}:{hash}", hex_key(9)), NET).unwrap();
    assert_eq!((read.secret[0], read.hash), (9, Some(HASH)));
    let swapped = swapped.unwrap();
    assert_eq!(swapped.secret[0], 0x21);
    assert_eq!(display_hex(&swapped.hash.unwrap()), hex_key(9));
    for bad in [
        format!("{}:{}", wif(2), &hash[..62]),
        format!("{}:{}", wif(2), wif(3)),
        "00".repeat(32),
    ] {
        assert!(parse_line(&bad, NET).is_none(), "{bad}");
    }
    let mainnet = dashcore::PrivateKey::new(
        EcdsaSecretKey::from_bytes(&[2; 32]).unwrap(),
        dashcore::Network::Mainnet,
    );
    assert!(parse_line(&mainnet.to_wif(), NET).is_none());
}

#[test]
fn no_key_and_more_than_the_most_keys_are_refused_without_the_text() {
    for empty in ["", "\n\n", "# only a comment\n"] {
        assert_eq!(
            parse(empty, NET).err().unwrap().code(),
            "invalid_argument",
            "{empty:?}"
        );
    }
    let line = format!("{}\n", hex_key(7));
    let most = line.repeat(MAX_KEY_IMPORT_LINES);
    assert_eq!(
        parse(&most, NET).ok().unwrap().0.len(),
        MAX_KEY_IMPORT_LINES
    );
    let refused = parse(&(most + &line), NET).err().unwrap();
    assert_eq!(refused.code(), "invalid_argument");
    assert!(!refused.to_string().contains(&hex_key(7)));
}

#[test]
fn a_key_holds_the_roles_platform_and_the_list_name() {
    let known = synced(vec![listed(HASH, ID)]);
    let owner = key(1, Purpose::OWNER, KeyType::ECDSA_HASH160, &ID);
    let payout = key(0, Purpose::TRANSFER, KeyType::ECDSA_HASH160, &ID);
    use AttachedKeyRole::{Owner, Payout, Voting};
    // One key as the owner, voting and payout key, as many owners set it up.
    let all = read(Some(identity(&HASH, vec![owner.clone(), payout.clone()])));
    assert_eq!(
        plan(&known, false, &ID, &all),
        Plan::Store(vec![Owner, Voting, Payout])
    );
    // Unlisted, and the list still names nothing: Platform's keys alone.
    let unlisted = synced(Vec::new());
    assert_eq!(
        plan(&unlisted, false, &ID, &all),
        Plan::Store(vec![Owner, Payout])
    );
    let owner_only = read(Some(identity(
        &HASH,
        vec![
            owner.clone(),
            key(0, Purpose::TRANSFER, KeyType::ECDSA_HASH160, &[9; 20]),
        ],
    )));
    assert_eq!(
        plan(&unlisted, false, &ID, &owner_only),
        Plan::Store(vec![Owner])
    );
    // The listed voting key needs no Platform read.
    let unread = Candidate {
        hash: HASH,
        identity: None,
    };
    assert_eq!(plan(&known, false, &ID, &unread), Plan::Store(vec![Voting]));
}

#[test]
fn a_disabled_key_a_key_of_another_type_and_another_key_hold_no_role() {
    let known = synced(vec![listed(HASH, [7; 20])]);
    let owner = key(1, Purpose::OWNER, KeyType::ECDSA_HASH160, &[8; 20]);
    let mut old_payout = key(0, Purpose::TRANSFER, KeyType::ECDSA_HASH160, &ID);
    old_payout.set_disabled_at(1);
    for keys in [
        vec![owner.clone()],
        vec![owner.clone(), old_payout],
        vec![
            owner.clone(),
            key(0, Purpose::TRANSFER, KeyType::BIP13_SCRIPT_HASH, &ID),
        ],
        vec![
            owner.clone(),
            key(0, Purpose::VOTING, KeyType::ECDSA_HASH160, &ID),
        ],
    ] {
        let candidate = read(Some(identity(&HASH, keys)));
        assert_eq!(
            plan(&known, false, &ID, &candidate),
            nothing(KeyImportResult::NoRole)
        );
    }
}

#[test]
fn what_could_not_be_read_is_unavailable_never_no_role() {
    let unread = Candidate {
        hash: HASH,
        identity: None,
    };
    let listed_elsewhere = synced(vec![listed(HASH, [7; 20])]);
    assert_eq!(
        plan(&listed_elsewhere, false, &ID, &unread),
        nothing(KeyImportResult::Unavailable)
    );
    // The list isn't synced: the key may be the voting key it would name.
    let unsynced = Known::of(ListView::default());
    let owner = key(1, Purpose::OWNER, KeyType::ECDSA_HASH160, &[8; 20]);
    let other = read(Some(identity(&HASH, vec![owner])));
    assert_eq!(
        plan(&unsynced, false, &ID, &other),
        nothing(KeyImportResult::Unavailable)
    );
    // Nothing says the hash is a masternode's: the row doesn't name it.
    assert_eq!(
        plan(&unsynced, false, &ID, &read(None)),
        unnamed(KeyImportResult::Unavailable)
    );
    assert_eq!(
        plan(&unsynced, false, &ID, &unread),
        unnamed(KeyImportResult::Unavailable)
    );
}

#[test]
fn a_hash_no_list_wallet_or_owner_identity_knows_is_no_masternode_and_is_not_named() {
    let known = synced(Vec::new());
    assert_eq!(
        plan(&known, false, &ID, &read(None)),
        unnamed(KeyImportResult::UnknownMasternode)
    );
    // An identity that is no masternode's: its TRANSFER key on the hash160
    // stores nothing under My masternodes.
    let payout = key(0, Purpose::TRANSFER, KeyType::ECDSA_HASH160, &ID);
    let plain = read(Some(identity(&HASH, vec![payout.clone()])));
    assert_eq!(
        plan(&known, false, &ID, &plain),
        unnamed(KeyImportResult::UnknownMasternode)
    );
    // Tracked already, it is a masternode whatever the list says now.
    assert_eq!(
        plan(&known, true, &ID, &plain),
        Plan::Store(vec![AttachedKeyRole::Payout])
    );
    assert_eq!(
        plan(&known, true, &ID, &read(None)),
        nothing(KeyImportResult::NoRole)
    );
}

fn line_of(text: &str) -> Line {
    let (mut lines, _) = parse(text, NET).ok().unwrap();
    lines.remove(0)
}

/// A line of two 64-hex values: what the session holds says which is the
/// hash; when nothing does, the line is left for Platform's key index.
#[test]
fn a_two_hex_line_takes_as_its_hash_the_value_the_session_knows_as_a_masternode() {
    let (key, hash) = (hex_key(9), display_hex(&HASH));
    let known = synced(vec![listed(HASH, [7; 20])]);
    let none = BTreeSet::new();
    for text in [format!("{key}:{hash}"), format!("{hash}:{key}")] {
        let mut line = line_of(&text);
        settle(&mut line, &known, &none);
        assert_eq!(
            (line.read.secret[0], line.read.hash),
            (9, Some(HASH)),
            "{text}"
        );
        assert!(!line.unsettled && line.swapped.is_none());
    }
    // Tracked, with no list: the same.
    let unlisted = synced(Vec::new());
    let mut line = line_of(&format!("{hash}:{key}"));
    settle(&mut line, &unlisted, &BTreeSet::from([HASH]));
    assert_eq!((line.read.secret[0], line.read.hash), (9, Some(HASH)));
    // Neither value is a known masternode: as written, and unsettled.
    for text in [format!("{key}:{hash}"), format!("{hash}:{key}")] {
        let mut line = line_of(&text);
        let written = line.read.secret[0];
        settle(&mut line, &unlisted, &none);
        assert!(line.unsettled, "{text}");
        assert_eq!(line.read.secret[0], written);
    }
    // A WIF is the key whatever the session knows: nothing to settle.
    let mut line = line_of(&format!("{}:{hash}", wif(2)));
    settle(&mut line, &unlisted, &none);
    assert!(!line.unsettled);
}
