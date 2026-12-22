//! What the official iOS and Android wallets left on a phone, read for the import of
//! docs/design/LEGACY-IMPORT.md.
//!
//! - [`wallet_file`]: Android's bitcoinj wallet file and key backup, streamed.
//! - [`crypt`]: their encryption, and the seed a phrase must give.
//! - [`security`]: Android's sealed wallet password and PIN, in every shape since 10.0.
//! - [`prefs`]: Android's DataStore files; [`android`]: the records kept in them.
//! - [`keychain`]: iOS's keychain account names and small values; [`chain_list`]: DashSync's list
//!   of the wallets a network has.
//! - [`db`]: the two apps' SQLite stores, read from a private copy.
//! - [`pin`]: the old wrong-PIN rules, as functions of a counter and a clock.
//!
//! Nothing here writes to, or deletes, an old file. Every parser takes its input as hostile:
//! sizes and counts are capped before memory is spent on them, nothing recurses on the input,
//! and a bad record is counted, not fatal to the records beside it.

pub mod android;
pub mod chain_list;
pub mod crypt;
pub mod db;
pub mod keychain;
pub mod pin;
pub mod prefs;
pub mod security;
pub mod wallet_file;

mod secret;
mod wire;

pub use secret::Secret;

/// The networks the old apps kept wallets on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Network {
    Mainnet,
    Testnet,
}

/// Why old data was not read. No variant carries any of its content.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum LegacyError {
    #[error("not readable: {0:?}")]
    Io(std::io::ErrorKind),
    /// The bytes are not what the old app writes.
    #[error("malformed: {0}")]
    Malformed(&'static str),
    /// Over a limit of this crate.
    #[error("too large: {0}")]
    TooLarge(&'static str),
    /// Well formed, but of a kind this build does not read.
    #[error("unsupported: {0}")]
    Unsupported(&'static str),
    /// The password, PIN or phrase does not open it.
    #[error("the key does not open it")]
    WrongKey,
    #[error("database: {0}")]
    Database(String),
}

impl From<std::io::Error> for LegacyError {
    fn from(e: std::io::Error) -> Self {
        Self::Io(e.kind())
    }
}
