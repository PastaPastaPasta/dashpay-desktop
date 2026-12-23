//! Copies the app made itself that open with a passphrase the vault no
//! longer takes: automatic backups from before a passphrase change, which are
//! made over for the current one, and the vault files and automatic backups a
//! recovery replaced, which go once this vault is proved to hold what they
//! hold. Nothing here touches a file the user saved, and nothing is given up
//! on the word of a file alone: every decision opens what it compares.

use super::compat::{
    self, BUNDLE_VERSION, BackupKek, BackupKeySlot, VAULT_PASSPHRASE_SLOT_AAD, WalletBackupBundle,
};
use super::{REC_MNEMONIC, REC_PASSPHRASE, REC_SEED, Vault, record_id, seed_record_wallet};
use crate::VaultError;
use crate::crypto::{self, Key32};
use crate::file::{self, VaultFile};
use crate::types::WalletId;

/// The records a backup of `wallet` holds.
fn wallet_records(wallet: &WalletId) -> [(&'static str, String); 3] {
    [REC_MNEMONIC, REC_PASSPHRASE, REC_SEED].map(|kind| (kind, record_id(wallet, kind)))
}

impl Vault {
    /// The backup KEK of slot P as it is now: `Locked` without one.
    fn current_backup_kek(&self) -> Result<BackupKek, VaultError> {
        let inner = self.inner();
        let slot = (inner.file.as_ref())
            .ok_or(VaultError::NoVault)?
            .slot_p
            .as_ref()
            .ok_or(VaultError::NotEncrypted)?;
        (inner.backup_kek.as_ref())
            .filter(|k| k.kdf == slot.kdf && k.salt == slot.salt)
            .cloned()
            .ok_or(VaultError::Locked)
    }

    /// What identifies the passphrase the copies the app made under earlier
    /// ones are to follow: `None` unless a change or a reset set one the user
    /// types. A secret nobody types is never one, nor is the passphrase a
    /// vault was made or encrypted with, which has no earlier one. A vault
    /// file an earlier version wrote says neither: `typed` is the caller's
    /// word on it, `true` only when it knows that no secret of the device
    /// opens this vault.
    pub fn old_copies_follow(&self, typed: bool) -> Option<Vec<u8>> {
        let inner = self.inner();
        let slot = inner.file.as_ref()?.slot_p.as_ref()?;
        (slot.copies_follow.unwrap_or(typed)).then(|| slot.salt.clone())
    }

    /// `bundle`, which this vault wrote under an earlier passphrase, made to
    /// open with the current one instead. Its records and its payload stay
    /// as they are, sealed under the bundle's own key; only the slot around
    /// that key is new. The bundle is opened whole first and the new slot
    /// afterwards, so what comes back is known to restore. `Corrupt` for a
    /// bundle that does not open; `InvalidArgument` for one that is not such
    /// a bundle ([`Self::own_key_only`]) or is of version 1, whose key is the
    /// vault's data key.
    pub fn reseal_backup_bundle(
        &self,
        bundle: &WalletBackupBundle,
        header: &[u8],
    ) -> Result<WalletBackupBundle, VaultError> {
        let refused = || VaultError::InvalidArgument("not an earlier passphrase's bundle".into());
        if bundle.version != BUNDLE_VERSION
            || !matches!(bundle.slot, BackupKeySlot::VaultPassphrase { .. })
            || !self.own_key_only(bundle)
        {
            return Err(refused());
        }
        let wallet = bundle.wallet_id().ok_or_else(refused)?;
        let dek = self.full_dek()?;
        let kek = self.current_backup_kek()?;
        let key = compat::own_bundle_key(bundle, &dek, &wallet, false)?;
        compat::open_with_key(bundle, &key, &wallet, false, header)?;
        let mut next = bundle.clone();
        next.slot = compat::vault_passphrase_slot(&kek, &key, &bundle.vault_id, &bundle.network)?;
        if !opens_with(&next, &kek, &key) {
            return Err(VaultError::Corrupt("the new backup slot".into()));
        }
        Ok(next)
    }

    /// Whether `bundle` is this vault's, opens with the current passphrase
    /// and holds the secrets the vault holds of its wallet: an older copy of
    /// that wallet is then no longer needed. Opens the bundle whole.
    pub fn bundle_is_current(
        &self,
        bundle: &WalletBackupBundle,
        header: &[u8],
    ) -> Result<bool, VaultError> {
        let Some(wallet) = bundle.wallet_id() else {
            return Ok(false);
        };
        if bundle.version != BUNDLE_VERSION
            || !self.wrote_bundle(bundle)
            || !self.has_wallet_secret(&wallet)
        {
            return Ok(false);
        }
        let dek = self.full_dek()?;
        let key = compat::own_bundle_key(bundle, &dek, &wallet, false)?;
        if !opens_with(bundle, &self.current_backup_kek()?, &key) {
            return Ok(false);
        }
        compat::open_with_key(bundle, &key, &wallet, false, header)?;
        let mut records = Vec::new();
        for (kind, id) in wallet_records(&wallet) {
            records.push((id, compat::open_record(bundle, &key, &wallet, false, kind)?));
        }
        let records: Vec<_> = (records.iter())
            .map(|(id, r)| (id.clone(), r.as_ref().map(|r| &r[..])))
            .collect();
        self.holds_records(&dek, &records)
    }

    /// The ids of the vaults whose replaced files are still beside this one
    /// (`vault.dwv.replaced-*`). Not this vault's own: a reset that failed
    /// leaves a copy of it.
    pub fn replaced_vault_ids(&self) -> Vec<Vec<u8>> {
        let own = self.vault_id();
        (file::replaced_files(&self.shared.dir).into_iter())
            .filter_map(|(_, f)| Some(f?.vault_id))
            .filter(|id| own.as_ref().is_none_or(|own| own[..] != id[..]))
            .collect()
    }

    /// Deletes each replaced vault file that holds nothing this vault does
    /// not: wallets this vault has the secrets of, which are read and checked
    /// here, and no other record (an attached masternode key, another
    /// wallet). One whose id is in `keep` stays, as does one that cannot be
    /// read. None goes while the vault file on disk is not the one checked:
    /// a change that failed half way leaves it so. Returns how many are left.
    /// Needs the full data key.
    pub fn retire_replaced_copies(&self, keep: &[Vec<u8>]) -> Result<u32, VaultError> {
        let dek = self.full_dek()?;
        let _writer = self.writer();
        if file::read(&self.shared.dir)? != self.inner().file {
            return Ok(file::replaced_copies(&self.shared.dir));
        }
        for (path, old) in file::replaced_files(&self.shared.dir) {
            let Some(old) = old.filter(|f| !keep.contains(&f.vault_id)) else {
                continue;
            };
            if self.holds_all_of(&dek, &old)? {
                std::fs::remove_file(&path)?;
            }
        }
        file::sync_dir(&self.shared.dir)?;
        let left = file::replaced_copies(&self.shared.dir);
        self.inner().replaced_copies = left;
        Ok(left)
    }

    /// Whether every record of `old` is one of this vault's own wallets'.
    /// A wallet's id is derived from its seed, so the same id is the same
    /// seed; each record here is opened, so none is only listed.
    fn holds_all_of(&self, dek: &Key32, old: &VaultFile) -> Result<bool, VaultError> {
        if old.network != self.shared.tag {
            return Ok(false);
        }
        let ours: Vec<String> = (old.records.keys())
            .filter_map(|id| seed_record_wallet(id))
            .flat_map(|w| wallet_records(&w).map(|(_, id)| id))
            .collect();
        for id in old.records.keys() {
            if !ours.contains(id) || self.read_record(dek, id)?.is_none() {
                return Ok(false);
            }
        }
        Ok(true)
    }
}

/// Whether `bundle`'s passphrase slot, under `kek`, gives `key`.
fn opens_with(bundle: &WalletBackupBundle, kek: &BackupKek, key: &Key32) -> bool {
    let BackupKeySlot::VaultPassphrase {
        kdf,
        salt,
        wrapped_key,
    } = &bundle.slot
    else {
        return false;
    };
    let aad = compat::slot_aad(
        VAULT_PASSPHRASE_SLOT_AAD,
        &bundle.vault_id,
        &bundle.network,
        kdf,
        salt,
    );
    *kdf == kek.kdf
        && *salt == kek.salt
        && crypto::open(&kek.key, wrapped_key, &aad)
            .is_some_and(|opened| subtle::ConstantTimeEq::ct_eq(&opened[..], &key[..]).into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        Credential, KdfParams, KdfPolicy, MemoryOsStore, UnlockScope, VaultConfig, mnemonic,
    };
    use key_wallet::Network;
    use std::sync::Arc;

    const PHRASE: &[u8] =
        b"abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
    const OLD: &[u8] = b"old pw";
    const NEW: &[u8] = b"new pw";

    fn reopen(dir: &std::path::Path) -> Vault {
        let config = VaultConfig {
            kdf: KdfPolicy::Fixed(KdfParams {
                m_kib: 8,
                t: 1,
                p: 1,
            }),
            os_store: Arc::new(MemoryOsStore::new()),
            ..Default::default()
        };
        Vault::open(dir.join("vault"), Network::Regtest, "regtest", config).unwrap()
    }

    /// A vault with the phrase's wallet and one more, and the first's id.
    fn two_wallets(dir: &std::path::Path) -> (Vault, WalletId) {
        let v = reopen(dir);
        v.create(Some(OLD)).unwrap();
        let secret = mnemonic::derive_secret(PHRASE, b"", false).unwrap();
        let id = mnemonic::wallet_id_for_seed(&secret.seed, Network::Regtest).unwrap();
        v.store_wallet_secret(&id, &secret).unwrap();
        v.store_wallet_secret(&[2; 32], &secret).unwrap();
        (v, id)
    }

    /// A reset whose write failed once the new file was in place: the open
    /// vault is still the old one, with both wallets, but the disk has the
    /// new one with one. The replaced file, the other's only copy, stays.
    #[test]
    fn a_replaced_file_stays_while_the_disk_holds_another_vault() {
        let dir = tempfile::tempdir().unwrap();
        let (v, id) = two_wallets(dir.path());
        crate::fault::arm(&dir.path().join("vault"), crate::fault::Fault::DirSync);
        assert!(v.recover_with_mnemonic(&id, PHRASE, b"", NEW).is_err());
        v.unlock(OLD, UnlockScope::Full).unwrap();
        assert_eq!(v.status().wallets_with_secrets.len(), 2);
        assert_eq!(v.retire_replaced_copies(&[]).unwrap(), 1);
        assert_eq!(file::replaced_copies(&dir.path().join("vault")), 1);
    }

    /// A reset stopped before its write leaves a copy of the vault as it
    /// is: not a replaced one, so its backups are this vault's, and it goes.
    #[test]
    fn a_copy_of_the_vault_itself_is_no_replaced_vault() {
        let dir = tempfile::tempdir().unwrap();
        let (v, _) = two_wallets(dir.path());
        file::keep_replaced_copy(&dir.path().join("vault"), 1).unwrap();
        assert_eq!(file::replaced_copies(&dir.path().join("vault")), 1);
        assert!(v.replaced_vault_ids().is_empty());
        assert_eq!(v.retire_replaced_copies(&[]).unwrap(), 0);
        v.authorize(
            crate::GrantPurpose::RevealSecret,
            Some(&[2; 32]),
            Credential::Passphrase(OLD),
        )
        .unwrap();
    }

    /// Only a change or a reset to a typed passphrase has the copies follow,
    /// from the write that sets it: one that failed before it leaves the
    /// vault as it was, and the next secret nobody types takes the mark away.
    #[test]
    fn copies_follow_only_a_typed_passphrase_that_was_set() {
        let dir = tempfile::tempdir().unwrap();
        let (v, id) = two_wallets(dir.path());
        assert_eq!(v.old_copies_follow(true), None, "as it was made");
        let to_typed = |old: &[u8], new: &[u8]| {
            v.apply_passphrase_change(v.check_passphrase_change(old, new)?.copies_follow())
        };
        let staging = dir.path().join("vault").join(file::TMP_NAME);
        std::fs::create_dir(&staging).unwrap();
        assert!(to_typed(OLD, NEW).is_err());
        assert_eq!(v.old_copies_follow(true), None, "the write failed");
        std::fs::remove_dir(&staging).unwrap();

        to_typed(OLD, NEW).unwrap();
        let first = v.old_copies_follow(true).expect("a typed one");
        let disk = file::read(&dir.path().join("vault")).unwrap().unwrap();
        assert_eq!(disk.slot_p.unwrap().copies_follow, Some(true));
        v.change_passphrase(NEW, b"a secret").unwrap();
        assert_eq!(v.old_copies_follow(true), None);
        v.recover_with_mnemonic(&id, PHRASE, b"", b"a secret")
            .unwrap();
        assert_eq!(v.old_copies_follow(true), None);
        v.recover_to_typed_passphrase(&id, PHRASE, b"", NEW)
            .unwrap();
        assert!(v.old_copies_follow(true).is_some_and(|salt| salt != first));
    }

    /// A start over sets a secret nobody types, so nothing follows it. The vault it kept aside is
    /// the only copy of the wallets' keys: once the user sets a passphrase, it stays until every
    /// wallet is back.
    #[test]
    fn a_vault_a_start_over_kept_stays_until_every_wallet_is_back() {
        let dir = tempfile::tempdir().unwrap();
        let (v, id) = two_wallets(dir.path());
        let secret = mnemonic::derive_secret(PHRASE, b"", false).unwrap();
        v.lock();
        assert_eq!(v.start_over(b"a secret").unwrap().len(), 2);
        assert_eq!(v.old_copies_follow(true), None);
        v.apply_passphrase_change(
            v.check_passphrase_change(b"a secret", NEW)
                .unwrap()
                .copies_follow(),
        )
        .unwrap();
        assert!(v.old_copies_follow(true).is_some());
        assert_eq!(v.retire_replaced_copies(&[]).unwrap(), 1);
        v.store_wallet_secret(&id, &secret).unwrap();
        assert_eq!(v.retire_replaced_copies(&[]).unwrap(), 1);
        v.store_wallet_secret(&[2; 32], &secret).unwrap();
        assert_eq!(v.retire_replaced_copies(&[]).unwrap(), 0);
    }

    /// A vault file from before the mark does not say whether its passphrase
    /// is one the user types: the caller does. Other writes keep it unsaid;
    /// the next passphrase says.
    #[test]
    fn a_vault_file_that_does_not_say_leaves_it_to_the_caller() {
        let dir = tempfile::tempdir().unwrap();
        let (v, id) = two_wallets(dir.path());
        let path = file::file_path(&dir.path().join("vault"));
        let mut old: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        let slot = old["slot_p"].as_object_mut().unwrap();
        assert_eq!(slot.remove("copies_follow"), Some(false.into()));
        std::fs::write(&path, serde_json::to_vec(&old).unwrap()).unwrap();
        drop(v);
        let v = reopen(dir.path());
        let salt = v.old_copies_follow(true).expect("the caller's word");
        assert_eq!(v.old_copies_follow(false), None);
        v.unlock(OLD, UnlockScope::Full).unwrap();
        let secret = mnemonic::derive_secret(PHRASE, b"", false).unwrap();
        v.store_wallet_secret(&[3; 32], &secret).unwrap();
        assert_eq!(v.old_copies_follow(true), Some(salt));
        assert_eq!(v.old_copies_follow(false), None);
        v.recover_with_mnemonic(&id, PHRASE, b"", NEW).unwrap();
        assert_eq!(v.old_copies_follow(true), None);
    }
}
