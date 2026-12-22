//! Where Android keeps the wallet password and the PIN, in every shape since 10.0.
//!
//! Both are sealed by an Android Keystore key, which only the phone can use: [`candidates`] says
//! what to ask it to open, most recent first, and the first that opens is the answer. From 11.6
//! there are also copies that need no Keystore ([`SpareCopy`]): the password under the PIN, and both
//! under the phrase.

use std::collections::BTreeMap;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;

use crate::crypt::SealedBlob;
use crate::prefs::Prefs;
use crate::{LegacyError, Secret};

/// Longest stored string looked at. The old app's are under 200 bytes.
const MAX_TEXT: usize = 4096;
const IV: &str = "encryption_iv";
/// The password's name in the `security_backup` DataStore.
const SPARE: &str = "wallet_password_backup";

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
            || self.backup.secret(SPARE).is_some()
            || self.files.keys().any(|f| f.starts_with(name))
    }
}

/// What to have the Keystore open for `what`, most recent first, without repeats.
///
/// Before 11.6 one IV served every value and was stored apart from them, and the copies of a
/// value and of the IV could be of different ages, so each value goes with each IV known.
///
/// The spare copies are asked for the password, which never changes. A spare copy of the PIN may
/// be from before the last change, so for the PIN only the value in force counts: the newer one,
/// or the older one where there is no newer. The old app's own mark that it moved the values is
/// no guide: it is set even when one could not be moved.
pub fn candidates(stores: &Stores, what: Sealed) -> Vec<SealedBlob> {
    let mut out = Vec::new();
    let primary = format!("primary_{}", what.alias());
    let sealed = stores.security(&primary);
    out.extend(sealed.and_then(|b| SealedBlob::parse(&b).ok()));

    let mut values: Vec<Vec<u8>> = Vec::new();
    match what {
        // Also when it can't be read: an older value is then an earlier PIN's.
        Sealed::Pin if stores.security.contains_key(&primary) => {}
        Sealed::Pin => values.extend(stores.security(what.alias())),
        Sealed::WalletPassword => {
            values.extend(stores.security(what.alias()));
            values.extend(decode(stores.backup.text(SPARE)));
            values.extend(stores.files(what.alias()));
        }
    }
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

/// A copy under something the user knows (11.6 and later).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpareCopy {
    blob: SealedBlob,
    salt: String,
}

impl SpareCopy {
    /// The wallet password under the PIN. Until 11.9.1 a new PIN left the copy under the old one,
    /// so a PIN that does not open it is not thereby wrong.
    pub fn password_under_pin(stores: &Stores) -> Option<Self> {
        Self::find(
            stores,
            Sealed::WalletPassword,
            "fallback_pin_",
            "dash_wallet_pin_",
        )
    }

    /// The wallet password or the PIN under the phrase. Opening either proves the phrase was this
    /// app's.
    pub fn under_phrase(stores: &Stores, what: Sealed) -> Option<Self> {
        Self::find(stores, what, "fallback_mnemonic_", "dash_wallet_")
    }

    fn find(stores: &Stores, what: Sealed, name: &str, salt: &str) -> Option<Self> {
        let sealed = stores.security(&format!("{name}{}", what.alias()))?;
        Some(Self {
            blob: SealedBlob::parse(&sealed).ok()?,
            salt: format!("{salt}{}", what.alias()),
        })
    }

    /// `typed` is the PIN, or the phrase in lower case with one space between words. One that
    /// does not open it is [`LegacyError::WrongKey`]. Slow: 100,000 rounds.
    pub fn open(&self, typed: &str) -> Result<Secret, LegacyError> {
        self.blob.open(typed, &self.salt)
    }
}

/// The PIN a sealed value held. The old app writes `test` there just before a new PIN, so
/// anything but digits is not a PIN.
pub fn pin(opened: Secret) -> Result<Secret, LegacyError> {
    let digits = opened.expose();
    if digits.is_empty() || digits.len() > 32 || !digits.iter().all(u8::is_ascii_digit) {
        return Err(LegacyError::Malformed("PIN"));
    }
    Ok(opened)
}
