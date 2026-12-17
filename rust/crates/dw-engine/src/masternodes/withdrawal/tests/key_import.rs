//! `import_keys` on a real session over the scripted [`Platform`]
//! (`key_import.rs`), and what an import is for: the keys it stores quote
//! and withdraw, several masternodes under one credential check.

use super::*;
use crate::masternodes::{
    AttachedKeyRole as Role, CreditWithdrawalState as State, KeyImportLine,
    KeyImportResult as Imported, Masternodes, MasternodesError, WithdrawalKeySource,
    WithdrawalReview,
};
use crate::platform::lease::session_tests::{Fixture, fixture};

/// A second evonode, with keys of its own.
const SECOND: [u8; 32] = [0x52; 32];
const SECOND_PAYOUT: [u8; 32] = [0x19; 32];
/// A key no masternode holds.
const STRANGER: [u8; 32] = [0x2c; 32];

struct Im {
    f: Fixture,
    plat: Arc<Platform>,
    mn: Masternodes,
}

fn second_identity(owner: &[u8; 32]) -> Identity {
    masternode_identity(
        &SECOND,
        vec![
            key(
                0,
                Purpose::TRANSFER,
                KeyType::ECDSA_HASH160,
                &hash_of(&SECOND_PAYOUT),
            ),
            key(1, Purpose::OWNER, KeyType::ECDSA_HASH160, &hash_of(owner)),
        ],
    )
}

impl Im {
    fn new(encrypted: bool) -> Self {
        let f = fixture(encrypted);
        let plat = Platform::new(&PRO_TX);
        *f.session.masternodes.withdrawals.seam.lock().unwrap() = Some(Seam {
            platform: Arc::clone(&plat),
            header_tip: Some(TIP),
            waits: Waits {
                recheck: Duration::from_secs(3600),
                ..WAITS
            },
        });
        Self {
            mn: f.session.masternodes(),
            plat,
            f,
        }
    }

    fn import(&self, text: &str) -> Result<Vec<KeyImportLine>, MasternodesError> {
        (self.f.engine).block_on(self.mn.import_keys(Zeroizing::new(text.to_owned())))
    }

    fn tracked(&self) -> Vec<[u8; 32]> {
        let manager = self.f.session.manager().unwrap();
        manager.tracked_masternode_hashes().into_iter().collect()
    }

    fn held(&self, hash: &[u8; 32], role: &str) -> Option<[u8; 20]> {
        (self.f.session.vault())
            .masternode_key_id(hash, role)
            .unwrap()
    }
}

fn line(
    line: u32,
    hash: Option<&[u8; 32]>,
    result: Imported,
    roles: &[Role],
    tracked: bool,
) -> KeyImportLine {
    KeyImportLine {
        line,
        pro_tx_hash: hash.map(display_hex),
        result,
        roles: roles.to_vec(),
        tracked,
    }
}

fn wif(secret: &[u8; 32]) -> String {
    use dashcore::ecdsa::EcdsaSecretKey;
    dashcore::PrivateKey::new(
        EcdsaSecretKey::from_bytes(secret).unwrap(),
        Network::Regtest,
    )
    .to_wif()
}

#[test]
fn keys_go_to_the_masternode_a_line_names_or_platform_finds_and_then_withdraw() {
    let im = Im::new(false);
    let hash = display_hex(&PRO_TX);
    let text = format!(
        "# evonode 1\n{}:{hash}\n{}\n\nnot a key\n{}:{hash}\n{}\n",
        hex::encode(OWNER_SECRET),
        wif(&PAYOUT_SECRET),
        hex::encode(STRANGER),
        hex::encode(STRANGER),
    );
    let before = im.f.session.masternodes.generation();
    let rows = im.import(&text).unwrap();
    assert_eq!(
        rows,
        [
            line(2, Some(&PRO_TX), Imported::Added, &[Role::Owner], true),
            line(3, Some(&PRO_TX), Imported::Added, &[Role::Payout], false),
            line(5, None, Imported::Invalid, &[], false),
            // Two hex values, and nothing here says yet which is the hash:
            // Platform holds this key for no identity of that id.
            line(6, None, Imported::UnknownMasternode, &[], false),
            // The list isn't synced here: the key may still be a voting key
            // it would name.
            line(7, None, Imported::Unavailable, &[], false),
        ]
    );
    assert_eq!(im.tracked(), [PRO_TX]);
    assert_eq!(im.held(&PRO_TX, "owner"), Some(hash_of(&OWNER_SECRET)));
    assert_eq!(im.held(&PRO_TX, "payout"), Some(hash_of(&PAYOUT_SECRET)));
    assert_eq!(im.held(&PRO_TX, "voting"), None);
    assert_eq!(im.f.session.masternodes.generation(), before + 1);
    for row in &rows {
        let shown = format!("{row:?}");
        for secret in [&OWNER_SECRET, &PAYOUT_SECRET, &STRANGER] {
            assert!(!shown.contains(&hex::encode(secret)), "{shown}");
        }
    }

    // What the import is for: the quote finds both keys.
    let quote = (im.f.engine)
        .block_on(im.mn.withdrawal_quote(im.f.wallet, hash.clone()))
        .unwrap();
    assert_eq!(
        quote.owner_key.map(|k| k.source),
        Some(WithdrawalKeySource::AttachedOwner)
    );
    assert_eq!(
        quote
            .payout_keys
            .iter()
            .map(|k| &k.source)
            .collect::<Vec<_>>(),
        [&WithdrawalKeySource::AttachedPayout]
    );

    // The same text again stores nothing and tells nobody.
    let again = im.import(&text).unwrap();
    assert_eq!(
        again[..2],
        [
            line(
                2,
                Some(&PRO_TX),
                Imported::AlreadyAdded,
                &[Role::Owner],
                false
            ),
            line(
                3,
                Some(&PRO_TX),
                Imported::AlreadyAdded,
                &[Role::Payout],
                false
            ),
        ]
    );
    assert_eq!(im.f.session.masternodes.generation(), before + 1);
}

#[test]
fn a_key_is_never_stored_over_another_and_a_locked_vault_takes_none() {
    let im = Im::new(true);
    (im.f.session.vault())
        .store_masternode_key(&PRO_TX, "payout", &STRANGER)
        .unwrap();
    let hash = display_hex(&PRO_TX);
    let text = format!(
        "{}:{hash}\n{}:{hash}\n",
        hex::encode(PAYOUT_SECRET),
        hex::encode(OWNER_SECRET)
    );
    let rows = im.import(&text).unwrap();
    assert_eq!(
        rows,
        [
            line(1, Some(&PRO_TX), Imported::KeyExists, &[Role::Payout], true),
            line(2, Some(&PRO_TX), Imported::Added, &[Role::Owner], false),
        ]
    );
    assert_eq!(im.held(&PRO_TX, "payout"), Some(hash_of(&STRANGER)));

    im.f.session.vault().lock();
    let reads = |im: &Im| im.plat.reads(Read::Identity) + im.plat.reads(Read::Holders);
    let before = reads(&im);
    assert_eq!(im.import(&text).unwrap_err().code(), "vault");
    assert_eq!(reads(&im), before, "refused before any read");
}

#[test]
fn a_platform_that_does_not_answer_stores_and_tracks_nothing() {
    let im = Im::new(false);
    im.plat.deviate(Read::Identity, Dev::Fail, ALWAYS);
    im.plat.deviate(Read::Holders, Dev::Fail, ALWAYS);
    let text = format!(
        "{}:{}\n{}\n",
        hex::encode(OWNER_SECRET),
        display_hex(&PRO_TX),
        hex::encode(PAYOUT_SECRET)
    );
    assert_eq!(
        im.import(&text).unwrap(),
        [
            line(1, None, Imported::Unavailable, &[], false),
            line(2, None, Imported::Unavailable, &[], false),
        ]
    );
    // A WIF is the key, so its line's hash is read by id: unanswered too,
    // and not named while nothing says it is a masternode's.
    let named = format!("{}:{}", wif(&OWNER_SECRET), display_hex(&PRO_TX));
    assert_eq!(
        im.import(&named).unwrap(),
        [line(1, None, Imported::Unavailable, &[], false)]
    );
    assert!(im.tracked().is_empty());
    assert_eq!(im.held(&PRO_TX, "owner"), None);
    // Once it answers, the same text is stored.
    im.plat.calm();
    let rows = im.import(&text).unwrap();
    assert_eq!(
        rows.iter().map(|r| r.result).collect::<Vec<_>>(),
        [Imported::Added, Imported::Added]
    );
}

/// The story an import serves: one owner key on two evonodes, given once
/// with no ProTx hash, then both withdrawn under grants of one credential
/// check (`Vault::authorize_set`), each bound to its own masternode.
#[test]
fn one_key_on_two_evonodes_is_stored_for_both_and_both_withdraw_under_one_credential_check() {
    let im = Im::new(false);
    (im.f.session.trust).set_mode(crate::platform::trust::TrustMode::Enforcing);
    im.plat
        .with(|w| w.others.push(second_identity(&OWNER_SECRET)));
    let rows = im.import(&hex::encode(OWNER_SECRET)).unwrap();
    let mut both = [PRO_TX, SECOND];
    both.sort_by_key(display_hex);
    assert_eq!(
        rows,
        both.map(|hash| line(1, Some(&hash), Imported::Added, &[Role::Owner], true))
    );
    let mut tracked = im.tracked();
    tracked.sort_by_key(display_hex);
    assert_eq!(tracked, both);

    let credits = AMOUNT;
    let charge = credits + Rules::at(PlatformVersion::latest()).unwrap().fee;
    let purposes = [PRO_TX, SECOND].map(|pro_tx_hash| GrantPurpose::MasternodeWithdraw {
        pro_tx_hash,
        max_credits: charge,
        destination: None,
    });
    let grants = (im.f.session.vault())
        .authorize_set(&purposes, Some(&im.f.wallet.0), Credential::None)
        .unwrap();
    assert_eq!(grants.len(), 2);
    let payouts = [
        payout_script(),
        CoreScript::new_p2pkh(hash_of(&SECOND_PAYOUT)),
    ];
    let withdraw = |n: usize, grant: &str| {
        let address = dashcore::Address::from_script(
            &dashcore::ScriptBuf::from_bytes(payouts[n].as_bytes().to_vec()),
            Network::Regtest,
        )
        .unwrap()
        .to_string();
        (im.f.engine).block_on(im.mn.withdraw_credits(
            im.f.wallet,
            display_hex(&[PRO_TX, SECOND][n]),
            WithdrawalReview::Owner {
                address,
                confirmed_not_p2sh: true,
            },
            WithdrawAmount::Credits { credits },
            None,
            grant.to_owned(),
        ))
    };
    // A grant signs for its own masternode only, and is left unspent by the
    // refusal.
    assert_eq!(
        withdraw(1, &grants[0].id).unwrap_err().code(),
        "masternodes.withdraw_target_mismatch"
    );
    for n in [0, 1] {
        let record = withdraw(n, &grants[n].id).unwrap();
        assert_eq!(record.state, State::Sent, "{record:?}");
        assert_eq!(record.pro_tx_hash, display_hex(&[PRO_TX, SECOND][n]));
    }
    let sent = im.plat.sent();
    assert_eq!(sent.len(), 2);
    let identities: Vec<_> = sent.iter().map(|b| decoded(b).identity_id).collect();
    assert_eq!(identities, [identity_of(&PRO_TX), identity_of(&SECOND)]);
    // Each grant is spent: neither signs a second withdrawal.
    for n in [0, 1] {
        assert!(withdraw(n, &grants[n].id).is_err());
    }
    assert_eq!(im.plat.sent().len(), 2);
}

/// A hex key written where the hash goes (`proTxHash:key`) is a value the
/// engine can't tell from a hash. Until the session knows which value is a
/// masternode's, neither is sent to Platform as an identity id nor named in
/// a row; Platform is asked only who holds a public key hash.
#[test]
fn a_hex_key_in_the_hash_place_is_never_sent_or_repeated() {
    let im = Im::new(false);
    let hash = display_hex(&PRO_TX);
    let swapped = format!("{hash}:{}", hex::encode(OWNER_SECRET));
    let rows = im.import(&swapped).unwrap();
    assert_eq!(
        rows,
        [line(1, None, Imported::UnknownMasternode, &[], false)]
    );
    assert_eq!(im.plat.reads(Read::Identity), 0, "no identity read by id");
    assert_eq!(im.plat.reads(Read::Holders), 1);
    assert!(im.tracked().is_empty());
    // As the tools write it, Platform's key index confirms the hash: the
    // identity holding the key has that id.
    let written = format!("{}:{hash}", hex::encode(OWNER_SECRET));
    assert_eq!(
        im.import(&written).unwrap(),
        [line(
            1,
            Some(&PRO_TX),
            Imported::Added,
            &[Role::Owner],
            true
        )]
    );
    assert_eq!(im.plat.reads(Read::Identity), 0);
    // Once the masternode is tracked the session knows which value is the
    // hash, in either order.
    let swapped = format!("{hash}:{}", hex::encode(PAYOUT_SECRET));
    assert_eq!(
        im.import(&swapped).unwrap(),
        [line(
            1,
            Some(&PRO_TX),
            Imported::Added,
            &[Role::Payout],
            false
        )]
    );
    assert_eq!(im.held(&PRO_TX, "payout"), Some(hash_of(&PAYOUT_SECRET)));
}

/// Withdraw all rewards sends a few evonodes at a time: withdrawals of
/// different evonodes run side by side, each under its own grant and its
/// own identity's lock, and each ends with its own record.
#[test]
fn withdrawals_of_different_evonodes_run_side_by_side() {
    let im = Im::new(false);
    (im.f.session.trust).set_mode(crate::platform::trust::TrustMode::Enforcing);
    im.plat
        .with(|w| w.others.push(second_identity(&OWNER_SECRET)));
    im.import(&hex::encode(OWNER_SECRET)).unwrap();
    let credits = AMOUNT;
    let charge = credits + Rules::at(PlatformVersion::latest()).unwrap().fee;
    let purposes = [PRO_TX, SECOND].map(|pro_tx_hash| GrantPurpose::MasternodeWithdraw {
        pro_tx_hash,
        max_credits: charge,
        destination: None,
    });
    let grants = (im.f.session.vault())
        .authorize_set(&purposes, Some(&im.f.wallet.0), Credential::None)
        .unwrap();
    let payouts = [
        payout_script(),
        CoreScript::new_p2pkh(hash_of(&SECOND_PAYOUT)),
    ];
    let withdraw = |n: usize| {
        let address = dashcore::Address::from_script(
            &dashcore::ScriptBuf::from_bytes(payouts[n].as_bytes().to_vec()),
            Network::Regtest,
        )
        .unwrap()
        .to_string();
        im.mn.withdraw_credits(
            im.f.wallet,
            display_hex(&[PRO_TX, SECOND][n]),
            WithdrawalReview::Owner {
                address,
                confirmed_not_p2sh: true,
            },
            WithdrawAmount::Credits { credits },
            None,
            grants[n].id.clone(),
        )
    };
    let (first, second) = (im.f.engine).block_on(async { tokio::join!(withdraw(0), withdraw(1)) });
    for (n, record) in [first, second].into_iter().enumerate() {
        let record = record.unwrap();
        assert_eq!(record.state, State::Sent, "{record:?}");
        assert_eq!(record.pro_tx_hash, display_hex(&[PRO_TX, SECOND][n]));
    }
    let mut identities: Vec<_> = (im.plat.sent().iter())
        .map(|b| decoded(b).identity_id)
        .collect();
    identities.sort();
    let mut both = [identity_of(&PRO_TX), identity_of(&SECOND)];
    both.sort();
    assert_eq!(identities, both);
}
