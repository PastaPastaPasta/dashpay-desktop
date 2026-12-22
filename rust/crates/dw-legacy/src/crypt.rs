//! How the old Android wallet encrypts, and what it derives from a phrase.
//!
//! - The wallet file: scrypt over the wallet password, then AES-256-CBC with PKCS#7 (dashj's
//!   `KeyCrypterScrypt`, the same code in 20.0.0 and 24.0.0).
//! - The spare copies of the password (11.6 and later): PBKDF2-HMAC-SHA256 over the PIN or the
//!   phrase, then AES-256-GCM.
//!
//! Every function here is slow on purpose: call it off the async and UI threads.

use aes::Aes256;
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use cbc::cipher::block_padding::Pkcs7;
use cbc::cipher::{BlockDecryptMut, KeyIvInit};
use sha2::{Sha256, Sha512};
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

use crate::{LegacyError, Secret};

/// Most memory one key derivation may take. dashj's target is N 65536, r 8: 64 MiB.
const MAX_SCRYPT_BYTES: u64 = 256 * 1024 * 1024;
/// Most of N x r x p; dashj's target is 2^19.
const MAX_SCRYPT_WORK: u64 = 1 << 22;
const MAX_SALT: usize = 1024;
const PBKDF2_ROUNDS: u32 = 100_000;
pub const SEED_LEN: usize = 64;

/// The key derivation parameters a wallet file carries.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScryptParams {
    salt: Vec<u8>,
    log_n: u8,
    r: u32,
    p: u32,
}

impl ScryptParams {
    /// Refuses what no old wallet asks for, before any memory is spent on it.
    pub fn new(salt: Vec<u8>, n: u64, r: u32, p: u32) -> Result<Self, LegacyError> {
        if n < 2 || !n.is_power_of_two() || r == 0 || p == 0 {
            return Err(LegacyError::Malformed("scrypt parameters"));
        }
        let blocks = n.checked_mul(u64::from(r));
        let memory = blocks.and_then(|b| b.checked_mul(128));
        let work = blocks.and_then(|b| b.checked_mul(u64::from(p)));
        if salt.len() > MAX_SALT
            || memory.is_none_or(|m| m > MAX_SCRYPT_BYTES)
            || work.is_none_or(|w| w > MAX_SCRYPT_WORK)
        {
            return Err(LegacyError::TooLarge("scrypt parameters"));
        }
        let params = Self {
            salt,
            log_n: n.trailing_zeros() as u8,
            r,
            p,
        };
        params.library()?;
        Ok(params)
    }

    fn library(&self) -> Result<scrypt::Params, LegacyError> {
        scrypt::Params::new(self.log_n, self.r, self.p, 32)
            .map_err(|_| LegacyError::Malformed("scrypt parameters"))
    }

    /// N x r x p.
    pub fn work(&self) -> u64 {
        (u64::from(self.r) * u64::from(self.p)) << self.log_n
    }
}

/// The AES key a wallet file's secrets are under.
pub struct WalletKey(Zeroizing<[u8; 32]>);

impl WalletKey {
    /// dashj hashes the password as two bytes per UTF-16 unit, high byte first
    /// (`KeyCrypterScrypt.convertToByteArray`).
    pub fn derive(params: &ScryptParams, password: &str) -> Result<Self, LegacyError> {
        let units: usize = password.encode_utf16().count();
        let mut wide = Zeroizing::new(Vec::with_capacity(units * 2));
        for unit in password.encode_utf16() {
            wide.extend_from_slice(&unit.to_be_bytes());
        }
        let mut key = Zeroizing::new([0u8; 32]);
        scrypt::scrypt(&wide, &params.salt, &params.library()?, key.as_mut())
            .map_err(|_| LegacyError::Malformed("scrypt parameters"))?;
        Ok(Self(key))
    }

    /// `None` when the padding does not verify, which is how a wrong key usually shows. One
    /// wrong key in about 256 passes, so the caller checks what comes out.
    pub(crate) fn open(&self, iv: &[u8; 16], data: &[u8]) -> Option<Secret> {
        if data.is_empty() || !data.len().is_multiple_of(16) {
            return None;
        }
        let mut buf = Zeroizing::new(data.to_vec());
        let len = cbc::Decryptor::<Aes256>::new((&*self.0).into(), iv.into())
            .decrypt_padded_mut::<Pkcs7>(&mut buf)
            .ok()?
            .len();
        buf.truncate(len);
        Some(Secret::from(buf))
    }
}

/// `[u32 BE IV length][IV][ciphertext and tag]`: what 11.6 and later store, base64 aside.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SealedBlob {
    pub iv: Vec<u8>,
    pub data: Vec<u8>,
}

impl SealedBlob {
    pub fn parse(bytes: &[u8]) -> Result<Self, LegacyError> {
        const BAD: LegacyError = LegacyError::Malformed("sealed blob");
        let (len, rest) = bytes.split_first_chunk::<4>().ok_or(BAD)?;
        let len = u32::from_be_bytes(*len) as usize;
        // The old app's own bound.
        if !(1..=32).contains(&len) {
            return Err(BAD);
        }
        let (iv, data) = rest.split_at_checked(len).ok_or(BAD)?;
        if data.len() <= 16 {
            return Err(BAD);
        }
        Ok(Self {
            iv: iv.to_vec(),
            data: data.to_vec(),
        })
    }

    /// Opens a copy sealed under a typed secret: the PIN or the phrase. The tag proves the
    /// secret, so [`LegacyError::WrongKey`] is an answer, not a guess.
    pub(crate) fn open(&self, typed: &str, salt: &str) -> Result<Secret, LegacyError> {
        let iv: &[u8; 12] = (self.iv.as_slice())
            .try_into()
            .map_err(|_| LegacyError::Unsupported("IV length"))?;
        let mut key = Zeroizing::new([0u8; 32]);
        pbkdf2::pbkdf2_hmac::<Sha256>(
            typed.as_bytes(),
            salt.as_bytes(),
            PBKDF2_ROUNDS,
            key.as_mut(),
        );
        Aes256Gcm::new((&*key).into())
            .decrypt(Nonce::from_slice(iv), self.data.as_slice())
            .map(Secret::new)
            .map_err(|_| LegacyError::WrongKey)
    }
}

/// Whether `phrase`, with no passphrase, gives `seed`: the seed a wallet file keeps beside its
/// phrase. As dashj does it: the words as stored, no Unicode normalization (its list is English).
pub fn phrase_gives_seed(phrase: &str, seed: &[u8]) -> bool {
    let mut made = Zeroizing::new([0u8; SEED_LEN]);
    pbkdf2::pbkdf2_hmac::<Sha512>(phrase.as_bytes(), b"mnemonic", 2048, made.as_mut());
    made.as_slice().ct_eq(seed).into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scrypt_parameters_are_bounded_before_use() {
        let ok = |n, r, p| ScryptParams::new(vec![1; 8], n, r, p);
        assert!(ok(16384, 8, 1).is_ok());
        assert!(ok(65536, 8, 1).is_ok());
        for (n, r, p) in [
            (0, 8, 1),
            (1, 8, 1),
            (3, 8, 1),
            (16384, 0, 1),
            (16384, 8, 0),
        ] {
            assert_eq!(
                ok(n, r, p),
                Err(LegacyError::Malformed("scrypt parameters"))
            );
        }
        for (n, r, p) in [
            (1 << 40, 8, 1),
            (1 << 63, u32::MAX, u32::MAX),
            (2, u32::MAX, 1),
            (16384, 8, u32::MAX),
        ] {
            assert_eq!(ok(n, r, p), Err(LegacyError::TooLarge("scrypt parameters")));
        }
        assert!(ScryptParams::new(vec![0; MAX_SALT + 1], 16384, 8, 1).is_err());
    }

    #[test]
    fn a_blob_needs_its_iv_and_more_than_a_tag() {
        assert!(SealedBlob::parse(&[]).is_err());
        assert!(SealedBlob::parse(&[0, 0, 0, 0, 1]).is_err());
        assert!(SealedBlob::parse(&[0xff; 64]).is_err());
        let mut blob = vec![0, 0, 0, 12];
        blob.extend([7; 12 + 16]);
        assert!(SealedBlob::parse(&blob).is_err());
        blob.push(7);
        assert_eq!(SealedBlob::parse(&blob).unwrap().data.len(), 17);
    }
}
