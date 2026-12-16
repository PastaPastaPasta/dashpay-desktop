//! Live Dash Platform Testnet end-to-end test for `dashpay://sign`
//! (DIP pasta-app-connect "Transition Signing").
//!
//! Exercises the real URI parser (`dw-uri`), real vault grant (`dw-vault`),
//! real engine review/signing/broadcast (`dw-engine` + `SdkSign`), and real
//! Dash Platform Testnet proof confirmation and stale-nonce replay handling.
//!
//! Run manually with a throwaway testnet mnemonic JSON/text file:
//! ```sh
//! DW_TESTNET_SIGN_MNEMONIC_FILE=~/.config/dashwallet-desktop/po-testnet-wallet.json \
//!   cargo test -p dw-engine --test testnet_app_sign --locked -- --ignored --nocapture
//! ```

use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use dash_sdk::platform::Fetch;
use dpp::identity::accessors::IdentityGettersV0;
use dpp::identity::identity_public_key::accessors::v0::IdentityPublicKeyGettersV0;
use dpp::identity::{Identity, Purpose};
use dpp::platform_value::BinaryData;
use dpp::platform_value::string_encoding::Encoding;
use dpp::prelude::Identifier;
use dpp::serialization::PlatformSerializable;
use dpp::state_transition::StateTransition;
use dpp::state_transition::identity_credit_transfer_transition::IdentityCreditTransferTransition;
use dpp::state_transition::identity_credit_transfer_transition::v0::IdentityCreditTransferTransitionV0;
use dw_engine::platform::SignError;
use dw_engine::{
    DashNetwork, Engine, EngineConfig, EngineEvent, EventSink, ImportOptions, SessionOptions,
};
use dw_uri::connect::{NetworkSel, Status};
use dw_uri::sign::{MAX_SIGN_URI_BYTES_OS, SignUri};
use dw_vault::{Credential, GrantPurpose, MemoryOsStore, VaultConfig};
use zeroize::Zeroizing;

/// Throwaway testnet e2e recipient identity (`TCzHeAhp1QRqW4wuZzZrs4wiBR3m3vnQDxJsbk1uFWd`).
const TESTNET_RECIPIENT: &str = "TCzHeAhp1QRqW4wuZzZrs4wiBR3m3vnQDxJsbk1uFWd";
const TRANSFER_CREDITS: u64 = 100_000;
const TEST_PASS: &[u8] = b"live-sign-e2e-pass";

struct Sink;
impl EventSink for Sink {
    fn emit(&self, _event: EngineEvent) {}
}

fn read_mnemonic_file(path: &str) -> Zeroizing<Vec<u8>> {
    let raw = std::fs::read_to_string(path).expect("read DW_TESTNET_SIGN_MNEMONIC_FILE");
    let trimmed = raw.trim();
    if trimmed.starts_with('{') {
        let v: serde_json::Value =
            serde_json::from_str(trimmed).expect("parse mnemonic JSON file");
        let phrase = v
            .get("mnemonic")
            .or_else(|| v.get("phrase"))
            .and_then(|s| s.as_str())
            .expect("JSON file must have `mnemonic` or `phrase`");
        Zeroizing::new(phrase.trim().as_bytes().to_vec())
    } else {
        Zeroizing::new(trimmed.as_bytes().to_vec())
    }
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
}

fn build_sign_uri_string(network_code: &str, exp: u64, st: &StateTransition) -> String {
    let bytes = st.serialize_to_bytes().expect("serialize unsigned ST");
    let st_b64 = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(&bytes);
    format!(
        "dashpay://sign?v=2&n={network_code}&exp={exp}&st={st_b64}&cb=https%3A%2F%2Fgov.dashhq.org%2Fcb"
    )
}

#[test]
#[ignore = "live Dash Platform testnet e2e test; writes a small testnet credit transfer"]
fn live_testnet_dashpay_sign_credit_transfer_and_stale_replay() {
    let file = std::env::var("DW_TESTNET_SIGN_MNEMONIC_FILE")
        .expect("set DW_TESTNET_SIGN_MNEMONIC_FILE to a throwaway testnet mnemonic file");
    let mnemonic = read_mnemonic_file(&file);

    let dir = dw_testutil::private_tempdir();
    let engine = Engine::new(
        EngineConfig {
            data_root: dir.path().join("data"),
            worker_threads: Some(2),
            vault: VaultConfig {
                os_store: Arc::new(MemoryOsStore::new()),
                ..VaultConfig::default()
            },
        },
        Arc::new(Sink),
    )
    .unwrap();

    let session = engine
        .block_on(engine.open_network(DashNetwork::Testnet, SessionOptions::default()))
        .unwrap();
    engine
        .block_on(session.set_trusted_quorums_only(true))
        .unwrap();

    // Create encrypted vault and import the testnet wallet.
    engine
        .block_on(session.vault_op(|v| v.create(Some(TEST_PASS))))
        .unwrap();
    let wallet_id = engine
        .block_on(session.import_wallet(
            mnemonic,
            Zeroizing::new(Vec::new()),
            ImportOptions {
                name: Some("Live Testnet E2E".into()),
                ..ImportOptions::default()
            },
        ))
        .unwrap();

    let dashpay = session.dashpay(wallet_id);

    // Discover the wallet's real testnet identities from live Dash Platform.
    let scan_grant = engine
        .block_on(session.vault_op(move |v| {
            v.authorize(
                GrantPurpose::IdentityScan,
                Some(&wallet_id.0),
                Credential::Passphrase(TEST_PASS),
            )
        }))
        .unwrap()
        .id;
    let found = engine
        .block_on(dashpay.discover_identities(scan_grant))
        .unwrap();
    eprintln!("[live-e2e] discovered {found} testnet identity(ies)");
    assert!(found >= 1, "testnet wallet must hold at least one identity");

    let summaries = dashpay.identities().unwrap();
    let me = summaries
        .first()
        .expect("at least one discovered identity")
        .clone();
    eprintln!(
        "[live-e2e] using identity {} (index {}, main_name={:?}, balance={:?})",
        me.identity, me.index, me.main_name, me.balance
    );

    let owner_id = Identifier::from_string(&me.identity, Encoding::Base58).unwrap();
    let recipient_id = Identifier::from_string(TESTNET_RECIPIENT, Encoding::Base58).unwrap();
    assert_ne!(
        owner_id, recipient_id,
        "choose a sender distinct from TESTNET_RECIPIENT"
    );

    // Build a standalone read-only testnet SDK client to inspect live on-chain
    // nonce & balances before and after `dashpay://sign` executes.
    let sdk = engine.block_on(async {
        let provider = rs_sdk_trusted_context_provider::TrustedHttpContextProvider::new(
            dpp::dashcore::Network::Testnet,
            None,
            std::num::NonZeroUsize::new(256).unwrap(),
        )
        .expect("trusted context provider");
        dash_sdk::SdkBuilder::new_testnet()
            .with_context_provider(provider)
            .build()
            .expect("build testnet SDK")
    });

    let (before_owner, before_nonce, before_recipient_balance) = engine.block_on(async {
        let owner = Identity::fetch(&sdk, owner_id)
            .await
            .expect("fetch sender identity")
            .expect("sender exists on testnet");
        let nonce = sdk
            .get_identity_nonce(owner_id, false, None)
            .await
            .expect("fetch sender nonce");
        let rec = Identity::fetch(&sdk, recipient_id)
            .await
            .expect("fetch recipient identity")
            .expect("recipient exists on testnet");
        (owner, nonce, rec.balance())
    });
    eprintln!(
        "[live-e2e] before: owner balance={}, nonce={}, keys={:?}, recipient balance={}",
        before_owner.balance(),
        before_nonce,
        before_owner
            .public_keys()
            .values()
            .map(|k| (k.id(), k.purpose(), k.security_level(), k.is_disabled()))
            .collect::<Vec<_>>(),
        before_recipient_balance
    );
    assert!(
        before_owner
            .public_keys()
            .values()
            .any(|k| !k.is_disabled() && k.purpose() == Purpose::TRANSFER),
        "sender identity must have an enabled TRANSFER key for credit transfer test"
    );

    // Construct a REAL unsigned IdentityCreditTransferTransition with next live nonce.
    let unsigned = StateTransition::IdentityCreditTransfer(IdentityCreditTransferTransition::V0(
        IdentityCreditTransferTransitionV0 {
            identity_id: owner_id,
            recipient_id,
            amount: TRANSFER_CREDITS,
            nonce: before_nonce + 1,
            user_fee_increase: 0,
            signature_public_key_id: 0,
            signature: BinaryData::default(),
        },
    ));

    // Encode into a real `dashpay://sign` URI and parse via `dw-uri`.
    let exp = now_secs() + 600;
    let uri_str = build_sign_uri_string("t", exp, &unsigned);
    let parsed: SignUri = dw_uri::sign::parse(&uri_str, MAX_SIGN_URI_BYTES_OS)
        .expect("parse dashpay://sign URI");
    assert_eq!(parsed.network, NetworkSel::Testnet);
    assert_eq!(
        parsed.callback.as_ref().map(|c| c.host()),
        Some("gov.dashhq.org")
    );

    // Negative check 1: wrong network (`n=m`) refuses before network read.
    let mainnet_uri =
        dw_uri::sign::parse(&build_sign_uri_string("m", exp, &unsigned), MAX_SIGN_URI_BYTES_OS)
            .unwrap();
    let net_err = engine
        .block_on(dashpay.app_sign_sheet(mainnet_uri))
        .unwrap_err();
    assert_eq!(net_err, SignError::Network);
    assert_eq!(net_err.status(), Some(Status::Failed));

    // Negative check 2: expired `exp` refuses with `SignError::Stale` (`ac=stale`).
    let expired_uri = dw_uri::sign::parse(
        &build_sign_uri_string("t", now_secs().saturating_sub(10), &unsigned),
        MAX_SIGN_URI_BYTES_OS,
    )
    .unwrap();
    let exp_err = engine
        .block_on(dashpay.app_sign_sheet(expired_uri))
        .unwrap_err();
    assert_eq!(exp_err, SignError::Stale);
    assert_eq!(exp_err.status(), Some(Status::Stale));

    // Step 1: Load the live approval sheet from Dash Platform Testnet.
    let sheet = engine
        .block_on(dashpay.app_sign_sheet(parsed.clone()))
        .expect("app_sign_sheet on live testnet");
    eprintln!(
        "[live-e2e] sheet loaded: kind={}, summary={:?}, key=#{} ({} {}), warnings={:?}",
        sheet.kind,
        sheet.summary,
        sheet.signing_key.key_id,
        sheet.signing_key.purpose,
        sheet.signing_key.security_level,
        sheet.warnings
    );
    assert_eq!(sheet.identity, me.identity);
    assert_eq!(sheet.signing_key.purpose, "TRANSFER");
    assert_eq!(sheet.signing_key.security_level, "CRITICAL");
    assert!(!sheet.raw_fields_json.is_empty());

    // Step 2: Authorize an explicit passphrase-backed `AppSign` grant bound to
    // `(identity, transition_hash, key_id)`.
    let (grant_id_bytes, grant_hash_bytes, grant_key_id) = (
        sheet.identity_id,
        sheet.transition_hash_bytes,
        sheet.signing_key.key_id,
    );
    let grant = engine
        .block_on(session.vault_op(move |v| {
            v.authorize(
                GrantPurpose::AppSign {
                    identity: grant_id_bytes,
                    transition_hash: grant_hash_bytes,
                    key_id: grant_key_id,
                },
                Some(&wallet_id.0),
                Credential::Passphrase(TEST_PASS),
            )
        }))
        .unwrap()
        .id;

    // Step 3: Sign as given and broadcast LIVE to Dash Platform Testnet, waiting
    // for cryptographic proof confirmation.
    let done = engine
        .block_on(dashpay.app_sign_approve(parsed.clone(), grant))
        .expect("app_sign_approve live broadcast & proof confirmation");
    eprintln!(
        "[live-e2e] CONFIRMED ON TESTNET! tx_id={}, identity={}, key_id={}",
        done.transaction_id, done.identity, done.key_id
    );
    assert_eq!(done.identity, me.identity);
    assert_eq!(done.key_id, sheet.signing_key.key_id);
    assert_eq!(done.transaction_id.len(), 64);

    // Step 4: Verify live on-chain state changed (nonce incremented & recipient credited).
    let (after_nonce, after_recipient_balance) = engine.block_on(async {
        sdk.refresh_identity_nonce(&owner_id).await;
        let nonce = sdk
            .get_identity_nonce(owner_id, false, None)
            .await
            .expect("fetch sender nonce after");
        let rec = Identity::fetch(&sdk, recipient_id)
            .await
            .expect("fetch recipient after")
            .expect("recipient exists");
        (nonce, rec.balance())
    });
    eprintln!(
        "[live-e2e] after: sender nonce={} (was {}), recipient balance={} (delta=+{})",
        after_nonce,
        before_nonce,
        after_recipient_balance,
        after_recipient_balance.saturating_sub(before_recipient_balance)
    );
    assert_eq!(after_nonce, before_nonce + 1, "sender nonce must increment");
    assert_eq!(
        after_recipient_balance,
        before_recipient_balance + TRANSFER_CREDITS,
        "recipient must receive exact transferred credits"
    );

    // Step 5: Build a DIFFERENT transition reusing the now-spent nonce
    // (`before_nonce + 1`, different amount) and verify live Dash Platform
    // Testnet rejects it and `dw-engine` maps it to `SignError::Stale` (`ac=stale`).
    let stale_st = StateTransition::IdentityCreditTransfer(IdentityCreditTransferTransition::V0(
        IdentityCreditTransferTransitionV0 {
            identity_id: owner_id,
            recipient_id,
            amount: TRANSFER_CREDITS + 1,
            nonce: before_nonce + 1,
            user_fee_increase: 0,
            signature_public_key_id: 0,
            signature: BinaryData::default(),
        },
    ));
    let stale_parsed = dw_uri::sign::parse(
        &build_sign_uri_string("t", now_secs() + 600, &stale_st),
        MAX_SIGN_URI_BYTES_OS,
    )
    .unwrap();
    let stale_sheet = engine
        .block_on(dashpay.app_sign_sheet(stale_parsed.clone()))
        .expect("sheet for stale-nonce transition");
    let (stale_id, stale_hash, stale_key) = (
        stale_sheet.identity_id,
        stale_sheet.transition_hash_bytes,
        stale_sheet.signing_key.key_id,
    );
    let stale_grant = engine
        .block_on(session.vault_op(move |v| {
            v.authorize(
                GrantPurpose::AppSign {
                    identity: stale_id,
                    transition_hash: stale_hash,
                    key_id: stale_key,
                },
                Some(&wallet_id.0),
                Credential::Passphrase(TEST_PASS),
            )
        }))
        .unwrap()
        .id;
    let stale_err = engine
        .block_on(dashpay.app_sign_approve(stale_parsed, stale_grant))
        .unwrap_err();
    eprintln!(
        "[live-e2e] spent-nonce transition returned: {stale_err:?} (status={:?})",
        stale_err.status()
    );
    assert_eq!(stale_err, SignError::Stale);
    assert_eq!(stale_err.status(), Some(Status::Stale));

    engine.block_on(engine.shutdown()).unwrap();
    eprintln!("[live-e2e] ALL LIVE TESTNET CHECKS PASSED!");
}
