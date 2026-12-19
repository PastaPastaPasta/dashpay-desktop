//! What Drive meters for the address-paid transitions the wallet signs
//! (#2276), against the fee bounds their grants carry. Built only with
//! Drive's own storage: `cargo test -p dw-engine --lib --features fee-meter
//! fee_bound`.
//!
//! Each shape runs the operations Drive converts its action into
//! (`action_convert_to_operations` at the pin) on a fresh state, both as
//! drive-abci's fee check estimates them (`apply_drive_operations` with
//! `apply = false`, the layer estimates) and as block execution charges
//! them (`apply = true`), and takes the larger. It adds the validation
//! operations drive-abci charges besides (`ValidationOperation`): the
//! inputs' nonce and balance fetch, each P2PKH witness (an ECDSA check, the
//! signable bytes' double SHA-256 at the most a transition may carry, the
//! public key's Hash160) and, for a create, each key's proof of possession
//! and the unique-key fetch of each key bound to a contract. The engine
//! signs these transitions with no fee increase (`address_transitions.rs`,
//! `put_with_address_funding` without settings).

use std::collections::BTreeMap;

use dpp::address_funds::PlatformAddress;
use dpp::block::block_info::BlockInfo;
use dpp::block::epoch::Epoch;
use dpp::identity::identity_public_key::accessors::v0::IdentityPublicKeyGettersV0;
use dpp::identity::identity_public_key::v0::IdentityPublicKeyV0;
use dpp::identity::v0::IdentityV0;
use dpp::identity::{Identity, IdentityPublicKey, KeyType};
use dpp::version::PlatformVersion;
use drive::drive::Drive;
use drive::drive::identity::key::fetch::{
    IdentityKeysRequest, KeyKindRequestType, KeyRequestType, OptionalSingleIdentityPublicKeyOutcome,
};
use drive::util::batch::drive_op_batch::AddressFundsOperationType;
use drive::util::batch::{DriveOperation, IdentityOperationType};
use drive::util::test_helpers::setup::setup_drive_with_initial_state_structure;

use super::super::keys_policy::registration_specs;
use super::super::platform_moves::Limits;
use super::super::registration_platform::{register_fee, register_keep, register_metered};

const DASH: u64 = 100_000_000_000;

/// The least headroom every bound keeps over what Drive meters for the
/// shapes below, as a fraction: the bound is at least `metered × (1 +
/// 1/HEADROOM_DIVISOR)`.
const HEADROOM_DIVISOR: u64 = 2;

fn address(n: u8) -> PlatformAddress {
    PlatformAddress::P2pkh([n; 20])
}

fn input_counts(version: &PlatformVersion) -> Vec<usize> {
    let max = version.dpp.state_transitions.max_address_inputs as usize;
    let mut counts = vec![1, 2, 3, 4, 8, max];
    counts.retain(|c| *c <= max);
    counts.dedup();
    counts
}

/// The wallet's registration keys on an identity `seed` names.
fn registration_identity(seed: u8, balance: u64) -> Identity {
    let public_keys: BTreeMap<_, _> = (registration_specs().into_iter())
        .map(|spec| {
            let mut secret = [seed; 32];
            secret[0] = spec.id as u8 + 1;
            let secret = dpp::secp256k1::SecretKey::from_secret_bytes(secret).unwrap();
            let data = dpp::secp256k1::PublicKey::from_secret_key(&secret)
                .serialize()
                .to_vec();
            let key = IdentityPublicKey::V0(IdentityPublicKeyV0 {
                id: spec.id,
                purpose: spec.purpose,
                security_level: spec.security_level,
                contract_bounds: spec.contract_bounds,
                key_type: KeyType::ECDSA_SECP256K1,
                read_only: false,
                data: data.into(),
                disabled_at: None,
            });
            (spec.id, key)
        })
        .collect();
    Identity::V0(IdentityV0 {
        id: [seed; 32].into(),
        public_keys,
        balance,
        revision: 0,
    })
}

fn apply(drive: &Drive, operations: Vec<DriveOperation<'static>>, version: &PlatformVersion) {
    drive
        .apply_drive_operations(operations, true, &BlockInfo::default(), None, version)
        .unwrap();
}

/// The larger of Drive's estimate and its charge for `operations`.
fn drive_fee(
    drive: &Drive,
    operations: impl Fn() -> Vec<DriveOperation<'static>>,
    version: &PlatformVersion,
) -> u64 {
    let block = BlockInfo::default();
    let estimated = drive
        .apply_drive_operations(operations(), false, &block, None, version)
        .unwrap()
        .total_base_fee();
    let charged = drive
        .apply_drive_operations(operations(), true, &block, None, version)
        .unwrap()
        .total_base_fee();
    estimated.max(charged)
}

/// What drive-abci charges besides the operations for `inputs` P2PKH
/// inputs.
fn witnesses(inputs: usize, version: &PlatformVersion) -> u64 {
    let fees = &version.fee_version;
    let hashing = &fees.hashing;
    let n = inputs as u64;
    let blocks = (version.system_limits.max_state_transition_size + 9).div_ceil(64) + 1;
    let ecdsa = KeyType::ECDSA_SECP256K1
        .signature_verify_cost(version)
        .unwrap();
    n * fees.processing.fetch_key_with_type_nonce_and_balance_cost
        + n * ecdsa
        + (hashing.single_sha256_base + hashing.sha256_per_block * n * blocks)
        + (hashing.single_sha256_base + hashing.sha256_per_block * n)
        + hashing.ripemd160_per_block * n
}

/// A fresh state with the DashPay contract (the registration keys' bounds)
/// whose `inputs` addresses hold 10 DASH each.
fn funded(inputs: usize, version: &PlatformVersion) -> Drive {
    use dpp::system_data_contracts::{SystemDataContract, load_system_data_contract};
    let drive = setup_drive_with_initial_state_structure(Some(version));
    let dashpay = load_system_data_contract(SystemDataContract::Dashpay, version).unwrap();
    drive
        .apply_contract(&dashpay, BlockInfo::default(), true, None, None, version)
        .unwrap();
    let seed = (1..=inputs as u8)
        .map(|i| {
            DriveOperation::AddressFundsOperation(AddressFundsOperationType::AddBalanceToAddress {
                address: address(i),
                balance_to_add: 10 * DASH,
            })
        })
        .collect();
    apply(&drive, seed, version);
    drive
}

fn spend_inputs(inputs: usize) -> Vec<DriveOperation<'static>> {
    (1..=inputs as u8)
        .map(|i| {
            DriveOperation::AddressFundsOperation(AddressFundsOperationType::SetBalanceToAddress {
                address: address(i),
                nonce: 1,
                balance: 9 * DASH,
            })
        })
        .collect()
}

/// An address funds transfer of `inputs` to one output, new or already
/// funded.
fn transfer_metered(inputs: usize, new_output: bool, version: &PlatformVersion) -> u64 {
    let drive = funded(inputs, version);
    let output = address(200);
    if !new_output {
        let seed =
            DriveOperation::AddressFundsOperation(AddressFundsOperationType::AddBalanceToAddress {
                address: output,
                balance_to_add: DASH,
            });
        apply(&drive, vec![seed], version);
    }
    let operations = || {
        let mut ops = spend_inputs(inputs);
        ops.push(DriveOperation::AddressFundsOperation(
            AddressFundsOperationType::AddBalanceToAddress {
                address: output,
                balance_to_add: inputs as u64 * DASH,
            },
        ));
        ops
    };
    drive_fee(&drive, operations, version) + witnesses(inputs, version)
}

/// A top-up of an existing identity from `inputs`, no output.
fn top_up_metered(inputs: usize, version: &PlatformVersion) -> u64 {
    let drive = funded(inputs, version);
    use dpp::identity::accessors::IdentityGettersV0;
    let identity = registration_identity(7, DASH);
    let id = identity.id().to_buffer();
    let create = DriveOperation::IdentityOperation(IdentityOperationType::AddNewIdentity {
        identity,
        is_masternode_identity: false,
    });
    apply(&drive, vec![create], version);
    let operations = || {
        let mut ops = vec![DriveOperation::IdentityOperation(
            IdentityOperationType::AddToIdentityBalance {
                identity_id: id,
                added_balance: inputs as u64 * DASH,
            },
        )];
        ops.extend(spend_inputs(inputs));
        ops
    };
    drive_fee(&drive, operations, version) + witnesses(inputs, version)
}

/// An identity create from `inputs` with the wallet's registration keys,
/// no output.
fn create_metered(inputs: usize, version: &PlatformVersion) -> u64 {
    use dpp::identity::accessors::IdentityGettersV0;
    let drive = funded(inputs, version);
    let identity = registration_identity(9, inputs as u64 * DASH);
    let id = identity.id().to_buffer();
    let ecdsa = KeyType::ECDSA_SECP256K1
        .signature_verify_cost(version)
        .unwrap();
    let mut keys = 0;
    for key in identity.public_keys().values() {
        keys += ecdsa;
        if let Some(bounds) = key.contract_bounds() {
            let contract = bounds.contract_id().expect("a contract bound").to_buffer();
            let request_type = match bounds.document_type() {
                Some(name) => KeyRequestType::ContractDocumentTypeBoundKey(
                    contract,
                    name.clone(),
                    key.purpose(),
                    KeyKindRequestType::CurrentKeyOfKindRequest,
                ),
                None => KeyRequestType::ContractBoundKey(
                    contract,
                    key.purpose(),
                    KeyKindRequestType::CurrentKeyOfKindRequest,
                ),
            };
            let request = IdentityKeysRequest {
                identity_id: id,
                request_type,
                limit: None,
                offset: None,
            };
            let (_, fee) = drive
                .fetch_identity_keys_with_costs::<OptionalSingleIdentityPublicKeyOutcome>(
                    request,
                    &Epoch::new(0).unwrap(),
                    None,
                    version,
                )
                .unwrap();
            keys += fee.total_base_fee();
        }
    }
    let operations = || {
        let mut ops = vec![DriveOperation::IdentityOperation(
            IdentityOperationType::AddNewIdentity {
                identity: identity.clone(),
                is_masternode_identity: false,
            },
        )];
        ops.extend(spend_inputs(inputs));
        ops
    };
    drive_fee(&drive, operations, version) + witnesses(inputs, version) + keys
}

/// Holds `bound` at least [`HEADROOM_DIVISOR`]'s headroom over `metered`.
fn covers(what: &str, protocol: u32, inputs: usize, bound: u64, metered: u64) {
    println!(
        "protocol {protocol} {what} inputs {inputs}: metered {metered}, bound {bound} ({:.2}x)",
        bound as f64 / metered as f64
    );
    assert!(
        bound >= metered + metered / HEADROOM_DIVISOR,
        "protocol {protocol} {what} with {inputs} inputs: bound {bound} \
         keeps less than half again over the metered {metered}"
    );
}

fn address_versions() -> impl Iterator<Item = &'static PlatformVersion> {
    (11..=PlatformVersion::latest().protocol_version).map(|v| PlatformVersion::get(v).unwrap())
}

/// A Platform send's grant ("Pay from Platform", not Max): the transfer's
/// bound covers what Drive meters for one to four inputs and the most a
/// transition takes, to a new output or a funded one, at every protocol
/// version with address funds; so does what the fee source keeps, which
/// Platform takes the fee from.
#[test]
fn fee_bound_covers_a_transfer() {
    for version in address_versions() {
        let limits = Limits::transfer_at(version);
        for inputs in input_counts(version) {
            let bound = limits.fee_bound(inputs);
            for new_output in [true, false] {
                let metered = transfer_metered(inputs, new_output, version);
                let what = if new_output {
                    "transfer to a new address"
                } else {
                    "transfer to a funded address"
                };
                covers(what, version.protocol_version, inputs, bound, metered);
                let keep = limits.keep(inputs);
                covers(
                    "transfer's fee source keeps",
                    version.protocol_version,
                    inputs,
                    keep,
                    metered,
                );
            }
        }
    }
}

/// A top-up from Platform's grant: the top-up's bound covers what Drive
/// meters for each input count, no output; so does what input 0 keeps,
/// which Platform takes the fee from (a Max keeps no more).
#[test]
fn fee_bound_covers_a_top_up() {
    for version in address_versions() {
        let limits = Limits::top_up_at(version);
        for inputs in input_counts(version) {
            let metered = top_up_metered(inputs, version);
            let bound = limits.fee_bound(inputs);
            covers("top-up", version.protocol_version, inputs, bound, metered);
            let keep = limits.keep(inputs);
            covers(
                "top-up's input 0 keeps",
                version.protocol_version,
                inputs,
                keep,
                metered,
            );
        }
    }
}

/// A Platform-funded registration's grant: the create's bound for the
/// wallet's six keys covers what Drive meters for each input count, no
/// output, and it is never below dpp's minimum fee for the shape; so does
/// what input 0 keeps, which Platform takes the fee from.
#[test]
fn fee_bound_covers_an_identity_create() {
    let keys = registration_specs().len();
    for version in address_versions() {
        for inputs in input_counts(version) {
            let metered = create_metered(inputs, version);
            let bound = register_metered(version, inputs, keys);
            assert!(bound >= register_fee(version, inputs, keys));
            covers(
                "identity create",
                version.protocol_version,
                inputs,
                bound,
                metered,
            );
            let keep = register_keep(version, inputs, keys);
            covers(
                "create's input 0 keeps",
                version.protocol_version,
                inputs,
                keep,
                metered,
            );
        }
    }
}
