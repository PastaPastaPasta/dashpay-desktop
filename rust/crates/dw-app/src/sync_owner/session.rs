//! An open network's session, as the owner of its sync sees it.

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use dw_engine::{NetworkSession, SpvState};

use super::{Chain, Doing, Seen};

/// A block's share of what a scan downloads, as the page counts it before it
/// asks (`BYTES_PER_BLOCK`, onboarding/birthHeight.ts).
const BYTES_PER_BLOCK: u64 = 680;

pub(crate) struct Session {
    pub session: Arc<NetworkSession>,
    /// Broadcasts that have not returned (`AppState::broadcasting`).
    pub broadcasts: Arc<AtomicUsize>,
}

impl Session {
    /// A broadcast, a username's registration, a top-up, a Shielded call: what
    /// closing the network asks about too, but for mixing, which would never
    /// end. A read that fails says that something may be on its way.
    fn busy(&self) -> bool {
        let broadcast = self.broadcasts.load(Ordering::SeqCst) > 0;
        broadcast
            || (self.session.leases())
                .map_or(true, |leases| crate::api::network::flows_run(&leases))
    }
}

impl Chain for Session {
    fn see(&self) -> Option<Seen> {
        let on = self.session.spv_state().ok()? != SpvState::Stopped;
        let wallets = self.session.wallet_load_states().ok();
        Some(Seen {
            network: self.session.network().dir_name(),
            on,
            busy: self.busy(),
            wallets: wallets.map(|w| w.iter().map(|w| w.wallet_id.to_string()).collect()),
            scanned: self.session.wallets_scanned(),
            left: (self.session.blocks_to_scan()).map(|blocks| u64::from(blocks) * BYTES_PER_BLOCK),
        })
    }

    fn start(&self) -> Doing<'_> {
        Box::pin(async { Ok(self.session.start_spv().await?) })
    }

    fn stop(&self) -> Doing<'_> {
        Box::pin(async { Ok(self.session.stop_spv().await?) })
    }

    fn reset(&self) -> Doing<'_> {
        Box::pin(async { crate::api::chain::reset_chain_data_of(&self.session).await })
    }
}
