use super::*;
use crate::platform::{registration_look, restored_locks};
use platform_wallet::AssetLockStatus;

impl Fixture {
    /// The lock of a registration made elsewhere from this phrase, which the
    /// scan found; `used`: Platform proved it used here already.
    fn paid_elsewhere(&self, status: AssetLockStatus, used: bool) -> (OutPoint, String) {
        let registration = platform_wallet::AssetLockFundingType::IdentityRegistration;
        let at = self.tracks(1, registration, 0, status);
        if used {
            let record = restored_locks::record_used(&self.session, self.wallet, at);
            self.engine.block_on(record);
        }
        (at, flow::b58(&flow::identity_for(at)))
    }

    fn starts(&self, lib: &Arc<Hooked>, grant: &str) -> Result<i64, RegistrationError> {
        let draft = self.engine.block_on(registration::start(
            &self.session,
            self.wallet,
            Arc::clone(lib),
            request("erin2"),
            grant.to_owned(),
        ))?;
        Ok(draft.parse().unwrap())
    }

    fn whole_grant(&self) -> String {
        self.grant(COIN, 10 * COIN * 1000, Credential::None)
    }

    fn finishes(&self, lib: &Arc<Hooked>, draft: i64) {
        self.settle(draft);
        let row = self.row(draft);
        assert_eq!((phase(&row), row.error), (Phase::Done, None));
        assert_eq!(lib.fake.counts(), (1, 1));
    }
}

const RECOVERED: AssetLockStatus = AssetLockStatus::RecoveredFromChain;

/// The phrase registered in another app while this one ran: a registration
/// here finds that identity instead of paying for a second one, whether or
/// not its payment is final or was checked here before.
#[test]
fn a_registration_finds_an_identity_made_in_another_app() {
    let states = [
        (AssetLockStatus::Broadcast, false),
        (RECOVERED, false),
        (RECOVERED, true),
    ];
    for (n, (status, used)) in states.into_iter().enumerate() {
        let f = fixture(false);
        let lib = Arc::new(f.over_the_library());
        let (_, identity) = f.paid_elsewhere(status, used);
        lib.fake.w().elsewhere = vec![(0, identity.clone())];
        let grant = f.whole_grant();
        let refused = f.starts(&lib, &grant).unwrap_err();
        assert_eq!(refused.code(), "registration.identity_found", "{n}");
        assert_eq!(lib.fake.w().identities, [(0, identity)], "{n}");
        assert_eq!(lib.fake.counts(), (0, 0), "{n}");
        assert!(f.rows().is_empty(), "{n}");
        let kept = (f.session.vault()).check_grant(
            &grant,
            dw_vault::GrantKind::PlatformOp,
            Some(&f.wallet.0),
        );
        assert!(kept.is_ok(), "{n}: the grant is used");
    }
}

/// A used payment whose identity the wallet cannot hold: Platform has none of
/// it, or the search does not reach it. It does not stand in the way of a
/// registration, which pays once.
#[test]
fn a_used_payment_with_no_identity_to_find_holds_nothing_up() {
    for exists in [false, true] {
        let f = fixture(false);
        let lib = Arc::new(f.over_the_library());
        let (_, identity) = f.paid_elsewhere(RECOVERED, true);
        if exists {
            lib.fake.w().elsewhere = vec![(FAR, identity)];
        }
        let draft = f.starts(&lib, &f.whole_grant()).unwrap();
        f.finishes(&lib, draft);
        assert_eq!(lib.fake.w().searches > 0, exists);
    }
}

/// Platform cannot say whether the payment made an identity, or the wallet
/// cannot search for it: nothing is paid, and a later start goes on.
#[test]
fn a_registration_that_cannot_check_pays_nothing() {
    let unanswered = [
        (
            PlatformError::Unavailable,
            "registration.identity_unchecked",
        ),
        (PlatformError::Timeout, "registration.identity_unchecked"),
        (
            PlatformError::SignerUnavailable,
            "platform.signer_unavailable",
        ),
    ];
    for (error, code) in unanswered {
        for searching in [false, true] {
            let f = fixture(false);
            let lib = Arc::new(f.over_the_library());
            let (_, identity) = f.paid_elsewhere(RECOVERED, true);
            lib.fake.w().elsewhere = vec![(FAR, identity)];
            let failure = Some(error.clone());
            match searching {
                true => lib.fake.w().unsearchable = failure,
                false => lib.fake.w().unreachable = failure,
            }
            let refused = f.starts(&lib, &f.whole_grant()).unwrap_err();
            assert_eq!(refused.code(), code, "{searching}");
            assert!(f.rows().is_empty(), "{code} {searching}");
            assert_eq!(lib.fake.counts(), (0, 0), "{code} {searching}");

            let mut w = lib.fake.w();
            (w.unreachable, w.unsearchable) = (None, None);
            drop(w);
            let draft = f.starts(&lib, &f.whole_grant()).unwrap();
            f.finishes(&lib, draft);
        }
    }
}

/// A registration already started looks again before it pays: it waits while
/// Platform is out of reach, and stops at an identity it finds, holding
/// nothing up.
#[test]
fn a_started_registration_looks_before_it_pays() {
    for ready in [Phase::Draft, Phase::KeysPrepared] {
        let f = fixture(false);
        let lib = Arc::new(f.over_the_library());
        let mut row = core_row(PLAIN);
        row.phase = ready.as_str().into();
        row.identity_index = (ready == Phase::KeysPrepared).then_some(1);
        let draft = f.insert(row);
        let (_, identity) = f.paid_elsewhere(RECOVERED, true);
        lib.fake.w().elsewhere = vec![(0, identity)];
        lib.fake.w().unreachable = Some(PlatformError::Unavailable);
        f.engine
            .block_on(registration::resume(
                &f.session,
                f.wallet,
                Arc::clone(&lib),
                &draft.to_string(),
                Some(f.whole_grant()),
            ))
            .unwrap();
        eventually("it waits for Platform", || {
            let shown = registration::statuses(&f.session, f.wallet, &*lib);
            let shown = f.engine.block_on(shown).unwrap();
            shown[0].waiting == Some(RegistrationWait::Network)
        });
        assert_eq!(f.row(draft).error, None);
        lib.fake.w().unreachable = None;
        f.settle(draft);
        let row = f.row(draft);
        let failure = (row.error.as_deref(), row.retryable);
        assert_eq!(failure, (Some("registration.identity_found"), false));
        assert_eq!(lib.fake.counts(), (0, 0));
        assert_eq!(lib.fake.w().identities.len(), 1);
        f.starts(&lib, &f.whole_grant())
            .expect("the stopped one holds nothing up");
    }
}

/// With no such payment nothing is asked of Platform and nothing is searched.
#[test]
fn a_registration_with_nothing_to_look_into_asks_nothing() {
    let f = fixture(false);
    let lib = Arc::new(f.over_the_library());
    lib.fake.w().unreachable = Some(PlatformError::Unavailable);
    let look = || {
        let look = registration_look::unknown_identity(&f.session, f.wallet, &*lib);
        f.engine.block_on(look)
    };
    assert_eq!(look(), Ok(None));
    lib.fake.w().unreachable = None;
    let draft = f.starts(&lib, &f.whole_grant()).unwrap();
    f.finishes(&lib, draft);
    // Its own payment and identity are nothing to look into either.
    lib.fake.w().unreachable = Some(PlatformError::Unavailable);
    assert_eq!(look(), Ok(None));
    assert_eq!(lib.fake.w().searches, 0);
}
