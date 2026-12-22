//! The small stores: Android's sealed password and PIN and its DataStore files, iOS's keychain
//! names, numbers and wallet lists.

use std::collections::BTreeMap;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use dw_legacy::android::{Stage, pending_payments, received_invitation, registration};
use dw_legacy::chain_list::{ChainLists, Standing, decode};
use dw_legacy::crypt::SealedBlob;
use dw_legacy::keychain::{
    DASHSYNC_EPOCH, DASHSYNC_SERVICE, Item, MasternodeRole, Metadata, SDK_SERVICE, creation_time,
    item, metadata, number, phrase,
};
use dw_legacy::prefs::Prefs;
use dw_legacy::security::{PasswordCopy, Sealed, Stores, candidates};
use dw_legacy::{LegacyError, Network, Secret};

const UNDER_PIN: &[u8] = include_bytes!("../testdata/password-under-pin.bin");
const UNDER_PHRASE: &[u8] = include_bytes!("../testdata/password-under-phrase.bin");
const PAYMENTS: &[u8] = include_bytes!("../testdata/pending-payments.preferences_pb");
const IDENTITY: &[u8] = include_bytes!("../testdata/platform-identity.preferences_pb");
const LIST_TWO: &[u8] = include_bytes!("../testdata/chain-list-two.bplist");
const LIST_EMPTY: &[u8] = include_bytes!("../testdata/chain-list-empty.bplist");
const LIST_300: &[u8] = include_bytes!("../testdata/chain-list-300.bplist");
const LIST_UTF16: &[u8] = include_bytes!("../testdata/chain-list-utf16.bplist");
const PASSWORD: &str = "7f3d1c5a-0000-4000-8000-00000000dead";
const LEGAL: &str = "legal winner thank year wave sausage worth useful legal winner thank yellow";

fn text(bytes: &[u8]) -> String {
    STANDARD.encode(bytes)
}

fn stores(security: &[(&str, &[u8])]) -> Stores {
    Stores {
        security: (security.iter())
            .map(|(name, bytes)| ((*name).to_owned(), text(bytes)))
            .collect(),
        ..Stores::default()
    }
}

/// `[IV length][IV][data]`.
fn blob(iv: u8, data: u8) -> Vec<u8> {
    let mut out = vec![0, 0, 0, 12];
    out.extend([iv; 12]);
    out.extend([data; 40]);
    out
}

#[test]
fn the_password_copies_open_with_the_pin_and_with_the_phrase() {
    let all = stores(&[
        ("fallback_pin_wallet_password_key", UNDER_PIN),
        ("fallback_mnemonic_wallet_password_key", UNDER_PHRASE),
    ]);
    let pin = PasswordCopy::under_pin(&all).unwrap();
    assert_eq!(pin.open("1937").unwrap().text(), Some(PASSWORD));
    assert_eq!(pin.open("1938"), Err(LegacyError::WrongKey));
    let by_phrase = PasswordCopy::under_phrase(&all).unwrap();
    assert_eq!(by_phrase.open(LEGAL).unwrap().text(), Some(PASSWORD));
    assert_eq!(by_phrase.open("1937"), Err(LegacyError::WrongKey));
    assert!(all.has_password());
    assert_eq!(PasswordCopy::under_pin(&Stores::default()), None);
    assert!(!Stores::default().has_password());
}

#[test]
fn the_new_shape_is_asked_for_before_the_old_one_with_every_iv() {
    let mut all = stores(&[
        ("primary_ui_pin_key", &blob(1, 2)),
        ("ui_pin_key", &[3; 20]),
        ("encryption_iv", &[4; 12]),
    ]);
    // The spare copies: an IV of another age, and the same value once more.
    all.files = BTreeMap::from([
        ("encryption_iv_backup.dat".to_owned(), text(&[5; 12])),
        ("ui_pin_key_backup.dat".to_owned(), text(&[3; 20])),
        ("ui_pin_key_backup2.dat".to_owned(), text(&[6; 20])),
        ("wallet_password_key_backup.dat".to_owned(), text(&[7; 20])),
    ]);
    let pairs = |what| -> Vec<(u8, u8)> {
        (candidates(&all, what).iter())
            .map(|b: &SealedBlob| (b.iv[0], b.data[0]))
            .collect()
    };
    assert_eq!(pairs(Sealed::Pin), [(1, 2), (4, 3), (5, 3), (4, 6), (5, 6)]);
    assert_eq!(pairs(Sealed::WalletPassword), [(4, 7), (5, 7)]);
}

#[test]
fn a_store_from_before_11_6_is_one_value_and_one_iv() {
    let old = stores(&[
        ("wallet_password_key", &[8; 52]),
        ("ui_pin_key", &[9; 20]),
        ("encryption_iv", &[1; 12]),
    ]);
    let found = candidates(&old, Sealed::WalletPassword);
    assert_eq!(found.len(), 1);
    assert_eq!((found[0].iv.len(), found[0].data.len()), (12, 52));
    let mut bad = old.clone();
    bad.security
        .insert("encryption_iv".into(), "not base64 !".into());
    assert!(candidates(&bad, Sealed::WalletPassword).is_empty());
}

#[test]
fn unsettled_payments_are_read_and_the_rest_counted() {
    let store = Prefs::parse(PAYMENTS).unwrap();
    let (payments, unreadable) = pending_payments(&store).unwrap();
    // A newer record, one from before the later fields; one abandoned; two that are nothing.
    assert_eq!((payments.len(), unreadable), (2, 2));
    assert_eq!(payments[0].txid, "ab".repeat(32));
    assert_eq!(payments[0].merchant.as_deref(), Some("Example Shop"));
    assert_eq!(
        (payments[0].fee_duffs, payments[0].gift_card),
        (Some(226), true)
    );
    assert_eq!(
        (payments[1].fee_duffs, payments[1].gift_card),
        (None, false)
    );
    assert_eq!(payments[1].transaction, [3, 0, 0, 0, 1]);
    assert_eq!(pending_payments(&Prefs::default()).unwrap(), (vec![], 0));
}

#[test]
fn a_paid_registration_keeps_its_payment_and_its_invitation() {
    let store = Prefs::parse(IDENTITY).unwrap();
    let found = registration(&store).unwrap();
    assert_eq!(found.stage, Stage::Paid);
    assert_eq!(found.username.as_deref(), Some("throwaway"));
    assert_eq!(found.asset_lock_txid, Some("12".repeat(32)));
    assert!(found.invitation.is_some());
    assert_eq!(store.number("identity_balance"), Some(-5));
    assert_eq!(store.bool("restoring"), Some(false));
    assert_eq!(registration(&Prefs::default()), None);
    assert_eq!(received_invitation(&store), None);
    assert!(!format!("{found:?}").contains("not-a-key"));
}

#[test]
fn keychain_names_say_what_an_item_is() {
    let id = "a1".repeat(32);
    let sdk = |account: &str| item(SDK_SERVICE, account);
    assert_eq!(
        sdk(&format!("wallet.mnemonic.{id}")),
        Some(Item::Phrase {
            wallet_id: id.clone()
        })
    );
    assert_eq!(
        sdk(&format!("masternode.1.{id}.4")),
        Some(Item::MasternodeKey {
            network: Network::Testnet,
            pro_tx_hash: id.clone(),
            role: MasternodeRole::Payout
        })
    );
    assert_eq!(
        sdk("invitation.pending.0.unbound"),
        Some(Item::Invitation {
            network: Network::Mainnet,
            wallet_id: None
        })
    );
    for not_ours in [
        "wallet.mnemonic.",
        "wallet.mnemonic.A1",
        "wallet.biometric",
        "masternode.0.zz.0",
        "invitation.pending.7.unbound",
        "WALLET_MNEMONIC_KEY_1",
    ] {
        assert_eq!(sdk(not_ours), None, "{not_ours}");
    }
    assert_eq!(sdk(&format!("masternode.0.{id}.3")), None);
    assert_eq!(sdk(&format!("masternode.0.{id}.0.x")), None);
    assert_eq!(
        item(DASHSYNC_SERVICE, "WALLET_MNEMONIC_KEY_9f3c21d7"),
        Some(Item::DashSyncPhrase {
            id: "9f3c21d7".into()
        })
    );
    assert_eq!(
        item(DASHSYNC_SERVICE, "CHAIN_WALLETS_KEY_b67a40f"),
        Some(Item::ChainList {
            chain: "b67a40f".into()
        })
    );
    // The verified time's name only looks like the time's.
    assert_eq!(
        item(DASHSYNC_SERVICE, "VERIFIED_WALLET_CREATION_TIME_9f3c21d7"),
        None
    );
}

#[test]
fn a_creation_time_counts_from_2001_only_where_it_must() {
    let at = |seconds: f64| creation_time(&seconds.to_le_bytes());
    // The same day of 2020, as an old and as a newer DashSync wrote it.
    assert_eq!(at(1_600_000_000.0), Some(1_600_000_000));
    assert_eq!(at(1_600_000_000.0 - 978_307_200.0), Some(1_600_000_000));
    // Older than any wallet: never earlier than DashSync's own floor.
    assert_eq!(at(1.0), Some(DASHSYNC_EPOCH));
    for unknown in [0.0, -5.0, f64::NAN, f64::INFINITY] {
        assert_eq!(at(unknown), None);
    }
    assert_eq!(creation_time(&[0; 7]), None);
}

#[test]
fn numbers_and_metadata() {
    assert_eq!(number(&[3, 0, 0, 0, 0, 0, 0, 0]), Some(3));
    assert_eq!(number(&[3]), None);
    let read = metadata(br#"{"name":" Savings ","birthHeight":2100000,"networks":["mainnet"]}"#);
    let known = Metadata {
        name: Some("Savings".into()),
        birth_height: Some(2_100_000),
    };
    assert_eq!(read, Ok(known));
    let odd = metadata(br#"{"name":"","birthHeight":-1,"more":{}}"#);
    assert_eq!(odd, Ok(Metadata::default()));
    assert!(metadata(b"[]").is_err());
    assert!(metadata("[".repeat(60_000).as_bytes()).is_err());
}

#[test]
fn a_phrase_item_is_put_on_one_line() {
    let read = |t: &str| phrase(Secret::from(t));
    assert_eq!(
        read(&format!(" {} ", LEGAL.replace(' ', "\n  "))).unwrap(),
        Secret::from(LEGAL)
    );
    // Japanese words, with the ideographic space their phrases use.
    let japanese = ["あいこくしん"; 24].join("\u{3000}");
    assert_eq!(
        read(&japanese).unwrap().text().unwrap().split(' ').count(),
        24
    );
    assert!(read("one two three").is_err());
    assert!(phrase(Secret::new(vec![0xff; 20])).is_err());
    assert!(phrase(Secret::new(vec![b'a'; 2000])).is_err());
}

#[test]
fn wallet_lists_are_read_as_dashsync_archived_them() {
    assert_eq!(
        decode(LIST_TWO).unwrap(),
        ["9f3c21d7e0a45b18", "c0ffee00c0ffee00"]
    );
    assert_eq!(decode(LIST_EMPTY).unwrap(), Vec::<String>::new());
    let long = decode(LIST_300).unwrap();
    assert_eq!((long.len(), long[299].as_str()), (300, "000000000000012c"));
    assert_eq!(decode(LIST_UTF16).unwrap()[1], "wallet é 🔑");
    for len in 0..LIST_TWO.len() {
        assert!(decode(&LIST_TWO[..len]).is_err(), "cut at {len}");
    }
    assert!(decode(b"").is_err());
}

#[test]
fn a_phrase_no_list_names_was_reset_unless_a_list_was_not_read() {
    let (main, test, devnet) = ("b67a40f", "2cbcf83", "1234567");
    let listed = "9f3c21d7e0a45b18";
    let mut lists = ChainLists::default();
    // No list at all is a layout nobody can vouch for.
    assert_eq!(lists.standing(listed), Standing::Unknown);
    lists.add(main, Some(LIST_EMPTY));
    assert_eq!(lists.standing(listed), Standing::Reset);
    lists.add(devnet, Some(LIST_TWO));
    assert_eq!(lists.standing(listed), Standing::OtherChain);
    lists.add(test, Some(LIST_TWO));
    assert_eq!(
        lists.standing(listed),
        Standing::Listed(vec![Network::Testnet])
    );
    assert_eq!(lists.standing("other"), Standing::Reset);
    for unread in [None, Some(&b"bplist00 damaged"[..])] {
        let mut lists = lists.clone();
        lists.add("fffffff", unread);
        assert_eq!(lists.standing("other"), Standing::Unknown);
        assert_eq!(
            lists.standing(listed),
            Standing::Listed(vec![Network::Testnet])
        );
    }
}
