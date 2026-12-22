//! What a locked wallet answers (`locked`, issue 139).

use std::collections::BTreeSet;

use serde_json::{Value, json};

use crate::api;
use crate::bridge::AppEvent;
use crate::ipc_tests::Demo;
use crate::locked::{self, ALLOWED};

/// A wallet with a passphrase, open.
fn unlocked() -> (Demo, String) {
    let demo = Demo::new();
    demo.open();
    demo.ok("create_vault", json!({ "passphrase": "typed" }));
    let wallet = demo.ok("create_wallet", json!({ "wordCount": 12 }));
    let id = wallet["walletId"].as_str().expect("an id").to_owned();
    (demo, id)
}

fn refused(answer: &Result<Value, Value>) -> bool {
    matches!(answer, Err(e) if e["code"] == "vault.locked" && e["data"]["kind"] == "lockGate")
}

/// Every registered command is either listed with a reason or refused, before it reads its arguments.
/// A new command is refused until it is listed.
#[test]
fn a_locked_wallet_refuses_every_command_that_is_not_listed() {
    let (demo, _) = unlocked();
    demo.ok("lock", json!({}));
    let answered: Vec<&str> = api::specs()
        .iter()
        .map(|(_, spec)| spec.name)
        .filter(|name| !locked::allowed(name) && !api::UNGRANTED.contains(name))
        .filter(|name| !refused(&demo.call(name, json!({}))))
        .collect();
    assert!(answered.is_empty(), "answered while locked: {answered:?}");
}

/// The list names commands that exist, each once, and no wallet read but the ones the lock screen shows.
#[test]
fn the_list_names_each_command_once() {
    let known: BTreeSet<&str> = api::specs().iter().map(|(_, spec)| spec.name).collect();
    let mut seen = BTreeSet::new();
    for (why, names) in ALLOWED {
        assert!(!why.is_empty() && !names.is_empty());
        for name in *names {
            assert!(known.contains(name), "{name} is no command");
            assert!(seen.insert(*name), "{name} is listed twice");
        }
    }
    for read in ["list_wallets", "balance", "history_page", "console_execute"] {
        assert!(!locked::allowed(read), "{read}");
    }
}

#[test]
fn the_lock_screens_own_reads_are_answered_and_an_unlock_gives_the_rest_back() {
    let (demo, id) = unlocked();
    demo.ok(
        "rename_wallet",
        json!({ "walletId": id, "name": "Savings" }),
    );
    let address = demo.ok("current_receive_address", json!({ "walletId": id }));
    demo.ok("lock", json!({}));
    assert!(refused(&demo.call("list_wallets", json!({}))));
    assert!(refused(&demo.call("balance", json!({ "walletId": id }))));
    let names = demo.ok("wallet_names", json!({}));
    let keys: BTreeSet<&str> = names[0]
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(
        keys,
        BTreeSet::from(["walletId", "name", "customName", "dpnsUsername"])
    );
    assert_eq!(names[0]["walletId"], id.as_str());
    assert_eq!(names[0]["customName"], "Savings");
    assert_eq!(
        demo.ok("current_receive_address", json!({ "walletId": id })),
        address
    );
    demo.ok("unlock", json!({ "passphrase": "typed" }));
    assert_eq!(demo.ok("list_wallets", json!({}))[0]["name"], "Savings");
    demo.ok("balance", json!({ "walletId": id }));
}

/// Mixing only is not locked, nor is a wallet without a passphrase, nor a window without a network.
#[test]
fn only_a_locked_vault_is_gated() {
    let (demo, id) = unlocked();
    demo.ok("lock", json!({}));
    demo.ok("unlock_mixing_only", json!({ "passphrase": "typed" }));
    demo.ok("balance", json!({ "walletId": id }));

    let demo = Demo::new();
    assert!(!refused(&demo.call("list_wallets", json!({}))));
    demo.open();
    demo.ok("list_wallets", json!({}));
    demo.ok("create_vault", json!({ "passphrase": null }));
    demo.ok("lock", json!({}));
    demo.ok("list_wallets", json!({}));
}

/// An event sent while the wallet is locked says that something changed, not how much or what.
#[test]
fn an_event_to_a_locked_window_carries_no_amounts() {
    let (demo, id) = unlocked();
    let balances = serde_json::from_value(demo.ok("balance", json!({ "walletId": id }))).unwrap();
    let event = AppEvent::Balances {
        network: "regtest".into(),
        wallet_id: id,
        balances,
    };
    assert_eq!(locked::event(demo.handle(), event.clone()), event);
    demo.ok("lock", json!({}));
    let AppEvent::Balances { balances, .. } = locked::event(demo.handle(), event) else {
        panic!("another event");
    };
    assert_eq!(balances, None);
}
