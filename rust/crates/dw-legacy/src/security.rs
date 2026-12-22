//! Where Android keeps the wallet password and the PIN, in every shape since 10.0.
//!
//! Both are sealed by an Android Keystore key, which only the phone can use: [`candidates`] says
//! what to ask it to open, most recent first, and the first that opens is the answer. From 11.6
//! the password also has copies that need no Keystore: [`PasswordCopy`], under the PIN and under
//! the phrase.

use std::collections::BTreeMap;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;

use crate::crypt::SealedBlob;
use crate::prefs::Prefs;
use crate::{LegacyError, Secret};

/// Longest stored string looked at. The old app's are under 200 bytes.
const MAX_TEXT: usize = 4096;
const IV: &str = "encryption_iv";

/// What is sealed; its Keystore alias and its name in the stores are the same word.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sealed {
    WalletPassword,
    Pin,
}

impl Sealed {
    pub fn alias(self) -> &'static str {
        match self {
            Self::WalletPassword => "wallet_password_key",
            Self::Pin => "ui_pin_key",
        }
    }

    /// Its name in the `security_backup` DataStore.
    fn spare(self) -> &'static str {
        match self {
            Self::WalletPassword => "wallet_password_backup",
            Self::Pin => "ui_pin_backup",
        }
    }
}

/// The stores, as read: none is needed.
#[derive(Debug, Clone, Default)]
pub struct Stores {
    /// SharedPreferences `security`, its strings.
    pub security: BTreeMap<String, String>,
    /// DataStore `security_backup` (11.3 and later).
    pub backup: Prefs,
    /// `files/security_backup/`, by file name (11.3 and later).
    pub files: BTreeMap<String, String>,
}

fn decode(text: Option<&str>) -> Option<Vec<u8>> {
    let text = text?.trim();
    if text.is_empty() || text.len() > MAX_TEXT {
        return None;
    }
    STANDARD.decode(text).ok()
}

impl Stores {
    fn security(&self, name: &str) -> Option<Vec<u8>> {
        decode(self.security.get(name).map(String::as_str))
    }

    /// The two file copies of `name`.
    fn files(&self, name: &str) -> impl Iterator<Item = Vec<u8>> {
        ["_backup.dat", "_backup2.dat"]
            .into_iter()
            .filter_map(move |end| decode(self.files.get(&format!("{name}{end}")).map(|s| &**s)))
    }

    /// Whether any store names a wallet password: an old wallet was here.
    pub fn has_password(&self) -> bool {
        let name = Sealed::WalletPassword.alias();
        ["", "primary_", "fallback_pin_", "fallback_mnemonic_"]
            .iter()
            .any(|p| self.security.contains_key(&format!("{p}{name}")))
            || self.backup.secret(Sealed::WalletPassword.spare()).is_some()
            || self.files.keys().any(|f| f.starts_with(name))
    }
}

/// What to have the Keystore open for `what`, most recent first, without repeats.
///
/// Before 11.6 one IV served every value and was stored apart from them, and the copies of a
/// value and of the IV could be of different ages, so each value goes with each IV known.
pub fn candidates(stores: &Stores, what: Sealed) -> Vec<SealedBlob> {
    let mut out = Vec::new();
    let primary = stores.security(&format!("primary_{}", what.alias()));
    out.extend(primary.and_then(|b| SealedBlob::parse(&b).ok()));

    let mut values: Vec<Vec<u8>> = Vec::new();
    values.extend(stores.security(what.alias()));
    values.extend(decode(stores.backup.text(what.spare())));
    values.extend(stores.files(what.alias()));
    let mut ivs: Vec<Vec<u8>> = Vec::new();
    ivs.extend(stores.security(IV));
    ivs.extend(decode(stores.backup.text("encryption_iv_backup")));
    ivs.extend(stores.files(IV));
    for data in &values {
        // The newer shape was also backed up as a value.
        out.extend(SealedBlob::parse(data).ok());
        for iv in ivs.iter().filter(|iv| (1..=32).contains(&iv.len())) {
            out.push(SealedBlob {
                iv: iv.clone(),
                data: data.clone(),
            });
        }
    }
    let mut seen: Vec<SealedBlob> = Vec::new();
    for blob in out {
        if !seen.contains(&blob) {
            seen.push(blob);
        }
    }
    seen
}

/// A copy of the wallet password under something the user knows (11.6 and later).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PasswordCopy {
    blob: SealedBlob,
    salt: &'static str,
}

impl PasswordCopy {
    pub fn under_pin(stores: &Stores) -> Option<Self> {
        Self::find(
            stores,
            "fallback_pin_wallet_password_key",
            "dash_wallet_pin_wallet_password_key",
        )
    }

    pub fn under_phrase(stores: &Stores) -> Option<Self> {
        Self::find(
            stores,
            "fallback_mnemonic_wallet_password_key",
            "dash_wallet_wallet_password_key",
        )
    }

    fn find(stores: &Stores, name: &str, salt: &'static str) -> Option<Self> {
        let blob = SealedBlob::parse(&stores.security(name)?).ok()?;
        Some(Self { blob, salt })
    }

    /// The wallet password. `typed` is the PIN, or the phrase in lower case with one space
    /// between words. A wrong one is [`LegacyError::WrongKey`]. Slow: 100,000 rounds.
    pub fn open(&self, typed: &str) -> Result<Secret, LegacyError> {
        self.blob.open(typed, self.salt)
    }
}
