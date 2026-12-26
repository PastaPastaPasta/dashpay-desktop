//! What a locked wallet answers (`locked`, issue 139).

use std::collections::BTreeSet;
use std::sync::Arc;
use std::time::Duration;

use serde_json::{Value, json};
use tauri::Manager;

use crate::api;
use crate::api::social::{DashPayEventInfo, EventKindName};
use crate::bridge::AppEvent;
use crate::ipc_tests::Demo;
use crate::locked::{self, ALLOWED};
use crate::state::{AppState, SessionSlot};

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
    for read in [
        "list_wallets",
        "balance",
        "history_page",
        "console_execute",
        "backups",
        "share_backup",
    ] {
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
    // A phrase's sheet closes with the lock: its check goes from memory.
    demo.ok("drop_phrase_check", json!({ "ticket": "gone" }));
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

/// Gives `command` on another thread while this one holds the network's slot, as an open or a
/// switch does; `change` runs while the command waits.
fn asked_while_opening(
    demo: &Demo,
    command: &'static str,
    change: impl FnOnce(&mut SessionSlot<'_>),
) -> Result<Value, Value> {
    let state = demo.handle().state::<AppState>();
    let mut slot = tauri::async_runtime::block_on(state.session_slot());
    let (sent, done) = std::sync::mpsc::channel();
    let call = demo.caller();
    std::thread::scope(|scope| {
        scope.spawn(move || sent.send(call(command, json!({}))));
        let early = done.recv_timeout(Duration::from_millis(300));
        change(&mut slot);
        drop(slot);
        assert!(
            early.is_err(),
            "answered before the network opened: {early:?}"
        );
        done.recv_timeout(Duration::from_secs(60))
            .expect("an answer")
    })
}

/// A command that waits for a network being opened goes by the wallet it then finds.
#[test]
fn a_command_that_waited_for_a_network_is_refused_when_that_is_locked() {
    let (demo, _) = unlocked();
    let state = demo.handle().state::<AppState>();
    let session = state.session_for_lock().expect("a session");
    // No network is open yet.
    tauri::async_runtime::block_on(state.session_slot()).take();
    let opens = Arc::clone(&session);
    let answer = asked_while_opening(&demo, "list_wallets", |slot| {
        opens.vault().lock();
        **slot = Some(opens);
    });
    assert!(refused(&answer), "{answer:?}");

    demo.ok("unlock", json!({ "passphrase": "typed" }));
    tauri::async_runtime::block_on(state.session_slot()).take();
    let answer = asked_while_opening(&demo, "list_wallets", |slot| **slot = Some(session));
    assert_eq!(answer.expect("an open wallet").as_array().unwrap().len(), 1);
}

/// So does closing the network, which takes the network's place itself: a locked wallet opened meanwhile
/// stays open.
#[test]
fn a_close_that_waited_for_a_network_leaves_a_locked_one() {
    let (demo, _) = unlocked();
    let state = demo.handle().state::<AppState>();
    let session = state.session_for_lock().expect("a session");
    tauri::async_runtime::block_on(state.session_slot()).take();
    let opens = Arc::clone(&session);
    let answer = asked_while_opening(&demo, "close_network", |slot| {
        opens.vault().lock();
        **slot = Some(opens);
    });
    assert!(refused(&answer), "{answer:?}");
    assert!(tauri::async_runtime::block_on(state.session_slot()).is_some());

    demo.ok("unlock", json!({ "passphrase": "typed" }));
    tauri::async_runtime::block_on(state.session_slot()).take();
    let answer = asked_while_opening(&demo, "close_network", |slot| **slot = Some(session));
    assert_eq!(answer, Ok(json!(true)));
}

/// The wallet locked, or a locked one opened, after the command was let in and before it began.
#[test]
fn a_command_is_judged_again_as_it_begins() {
    let (demo, _) = unlocked();
    let state = demo.handle().state::<AppState>();
    let begin = |name: &str| {
        let mut ran = false;
        let body = async {
            ran = true;
            Ok(())
        };
        let answer = tauri::async_runtime::block_on(locked::run(&state, name, body));
        (ran, answer.map_err(|e| serde_json::to_value(e).unwrap()))
    };
    assert_eq!(begin("list_wallets"), (true, Ok(())));
    state.session_for_lock().expect("a session").vault().lock();
    let (ran, answer) = begin("list_wallets");
    assert!(!ran && refused(&answer.map(|()| Value::Null)));
    assert_eq!(begin("lock_status"), (true, Ok(())));
}

/// A command that waited for a network keeps the open wallet it reached, also when that locks later.
#[test]
fn a_command_keeps_the_wallet_it_reached() {
    let (demo, _) = unlocked();
    let state = demo.handle().state::<AppState>();
    let session = state.session_for_lock().expect("a session");
    tauri::async_runtime::block_on(state.session_slot()).take();
    let body = async {
        *state.session_slot().await = Some(Arc::clone(&session));
        state.session().await?;
        session.vault().lock();
        state.session().await.map(drop)
    };
    let went_on = tauri::async_runtime::block_on(locked::run(&state, "list_wallets", body));
    assert!(went_on.is_ok(), "{went_on:?}");
}

/// A command under way when its own wallet locks goes on: it may have done something already.
#[test]
fn a_command_under_way_at_the_lock_goes_on() {
    let (demo, _) = unlocked();
    let answer = asked_while_opening(&demo, "list_wallets", |slot| {
        slot.as_ref().expect("a session").vault().lock();
    });
    assert_eq!(answer.expect("goes on").as_array().unwrap().len(), 1);
    assert!(refused(&demo.call("list_wallets", json!({}))));
}

/// The page calls the device's functions without its own gate (app/device.ts), the lock screen's too.
#[test]
fn every_device_function_is_answered() {
    for name in api::device::NAMES {
        assert!(locked::allowed(name), "{name}");
    }
}

/// An event sent while the wallet is locked, or of a network that is not open, says that something
/// changed, not how much or what.
#[test]
fn an_event_to_a_locked_window_carries_no_amounts_and_no_news() {
    let (demo, id) = unlocked();
    let balances = serde_json::from_value(demo.ok("balance", json!({ "walletId": id }))).unwrap();
    let news = DashPayEventInfo {
        id: 1,
        kind: EventKindName::RequestReceived,
        contact: Some("them".into()),
        reference: None,
        at: 0,
        read_at: None,
    };
    let events = [
        AppEvent::Balances {
            network: "regtest".into(),
            wallet_id: id.clone(),
            balances,
        },
        AppEvent::DashPayNews {
            network: "regtest".into(),
            wallet_id: id,
            identity: "me".into(),
            events: vec![news],
            more: 2,
        },
    ];
    let sent = |event: &AppEvent| locked::event(demo.handle(), event.clone());
    let bare = |event: &AppEvent| match sent(event) {
        AppEvent::Balances { balances, .. } => balances.is_none(),
        AppEvent::DashPayNews { events, more, .. } => events.is_empty() && more == 3,
        _ => false,
    };
    for event in &events {
        assert_eq!(sent(event), *event);
        let mut other = event.clone();
        if let AppEvent::Balances { network, .. } | AppEvent::DashPayNews { network, .. } =
            &mut other
        {
            *network = "testnet".into();
        }
        assert!(bare(&other), "another network's");
    }
    demo.ok("lock", json!({}));
    for event in &events {
        assert!(bare(event));
    }
}

/// The page's events pass the filter.
#[test]
fn a_locked_windows_events_are_filtered_on_their_way() {
    let (demo, _) = unlocked();
    demo.ok("lock", json!({}));
    let state = demo.handle().state::<AppState>();
    let session = state.session_for_lock().expect("a session");
    let wallet = session.wallet_infos().unwrap()[0].wallet_id;
    let balances = session.balances(&wallet).unwrap().unwrap_or_default();
    let seen = demo.events();
    let sink =
        crate::bridge::TauriSink::new(demo.handle().clone(), Arc::clone(&state.memory)).unwrap();
    dw_engine::EventSink::emit(
        &sink,
        dw_engine::EngineEvent::Balances {
            network: dw_engine::DashNetwork::Regtest,
            wallet_id: wallet,
            balances: Some(balances),
        },
    );
    let at = std::time::Instant::now();
    loop {
        let sent = seen
            .lock()
            .unwrap()
            .iter()
            .rev()
            .find(|e| e.contains("\"balances\""))
            .cloned();
        if let Some(sent) = sent {
            let event: Value = serde_json::from_str(&sent).unwrap();
            assert_eq!(event["balances"], Value::Null, "{event}");
            return;
        }
        assert!(at.elapsed() < Duration::from_secs(20), "no event");
        std::thread::sleep(Duration::from_millis(5));
    }
}
