//! Seals: a public list of file fingerprints that nobody can change or back-date.
//!
//! A wallet seals the fingerprint of a file. The network's own clock gives the
//! time, and the first seal of a fingerprint stays for good. Other wallets can
//! add their names beside it. The file itself never comes here.
//!
//! There is no owner and no money: no call removes a seal, moves one to
//! another wallet, or changes its number, its time or its label.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env,
    String, Vec,
};

#[cfg(test)]
mod test;

/// The longest label, in bytes. A letter such as "ş" takes two.
const LONGEST_LABEL: u32 = 60;
/// The most wallets beside one seal, so that its record stays small. Any wallet may be one of
/// them, a stranger's too: twenty strangers leave no place for a friend, but never touch the seal.
const MOST_NAMES: u32 = 20;
/// The most seals one call of `seals_of` answers.
const MOST_SEALS_ASKED: u32 = 20;

/// One day of ledgers: one closes about every five seconds.
const DAY: u32 = 17_280;
/// The life the constructor gives the contract, which the publish pays once.
const PUBLISH_KEEP: u32 = 14 * DAY;
/// A call tops the contract up only when this much or less is left...
const CONTRACT_TOP_UP_BELOW: u32 = 6 * DAY;
/// ...and then to this, so no call pays for more than a week of its life.
const CONTRACT_KEEP: u32 = 7 * DAY;
/// The same for a record a call writes: at 29 days left or less, back to 30.
const RECORD_TOP_UP_BELOW: u32 = 29 * DAY;
const RECORD_KEEP: u32 = 30 * DAY;

/// Every refusal this contract makes, numbered from 900.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// Not 64 characters of 0 to 9 and a to f.
    FingerprintNotValid = 900,
    /// The label is empty or longer than 60 bytes.
    LabelLength = 901,
    /// This fingerprint has a seal already, and the first one stays.
    AlreadySealed = 902,
    /// No seal has this fingerprint.
    NoSuchSeal = 903,
    /// This wallet sealed it, or its name is beside it already.
    AlreadyBeside = 904,
    /// Twenty names are beside this seal.
    NamesFull = 905,
}

/// A wallet that added its name beside a seal, and when.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct NameBeside {
    pub wallet: Address,
    pub added_at: u64,
}

/// One seal. Only `names` ever grows; the rest is written once.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Seal {
    /// 1 for the first seal of this contract, then 2, 3 and so on.
    pub number: u32,
    /// The file's SHA-256 fingerprint, as 32 bytes.
    pub fingerprint: BytesN<32>,
    /// The wallet that sealed it.
    pub by: Address,
    /// The network's time when it was sealed, in seconds since 1970.
    pub sealed_at: u64,
    pub label: String,
    pub names: Vec<NameBeside>,
}

/// A part of one wallet's list of seals.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WalletSeals {
    /// How many seals the wallet has in all.
    pub count: u32,
    /// The seals asked for, newest first.
    pub seals: Vec<Seal>,
    /// The `before` that asks for the next part; 0 when this was the last.
    pub next_before: u32,
}

// The total lives with the contract. Every other key has a record of its own,
// so no record grows as more files are sealed.
//
// The network lets a change write only the records that its trial run named. So
// no key is made from the total, which other wallets move while a person looks
// at the wallet: a record for each number would stop every seal but the first.
#[contracttype]
#[derive(Clone)]
enum DataKey {
    SealTotal,
    /// The seal of a fingerprint.
    SealRecord(BytesN<32>),
    /// How many seals a wallet has.
    WalletSealCount(Address),
    /// The fingerprint of a wallet's first, second, third... seal.
    WalletSealAt(Address, u32),
}

/// A fingerprint was sealed.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Sealed {
    #[topic]
    pub fingerprint: BytesN<32>,
    #[topic]
    pub by: Address,
    pub number: u32,
    pub label: String,
}

/// A wallet added its name beside a seal.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct NameAdded {
    #[topic]
    pub fingerprint: BytesN<32>,
    #[topic]
    pub wallet: Address,
    /// How many names are beside the seal now.
    pub names: u32,
}

#[contract]
pub struct Seals;

#[contractimpl]
impl Seals {
    /// Runs once, when the contract is published: keeps it alive two weeks.
    pub fn __constructor(e: &Env) {
        e.storage().instance().set(&DataKey::SealTotal, &0u32);
        e.storage()
            .instance()
            .extend_ttl(PUBLISH_KEEP, PUBLISH_KEEP);
    }

    /// Any wallet, for itself: seals a fingerprint that has no seal yet, and answers its number.
    /// The trial run may show a lower number, when others seal before this one arrives.
    pub fn seal(e: &Env, by: Address, fingerprint: String, label: String) -> Result<u32, Error> {
        by.require_auth();
        let fingerprint = read_fingerprint(e, &fingerprint)?;
        if label.is_empty() || label.len() > LONGEST_LABEL {
            return Err(Error::LabelLength);
        }
        let record = DataKey::SealRecord(fingerprint.clone());
        if e.storage().persistent().has(&record) {
            return Err(Error::AlreadySealed);
        }

        let number = Self::total(e) + 1;
        let place = seal_count(e, &by) + 1;
        let seal = Seal {
            number,
            fingerprint: fingerprint.clone(),
            by: by.clone(),
            sealed_at: e.ledger().timestamp(),
            label: label.clone(),
            names: Vec::new(e),
        };
        keep(e, &record, &seal);
        keep(e, &DataKey::WalletSealAt(by.clone(), place), &fingerprint);
        keep(e, &DataKey::WalletSealCount(by.clone()), &place);
        e.storage().instance().set(&DataKey::SealTotal, &number);
        keep_contract(e);

        Sealed {
            fingerprint,
            by,
            number,
            label,
        }
        .publish(e);
        Ok(number)
    }

    /// Any wallet, for itself: adds its name beside a seal that another wallet made, once.
    /// Of two names for one seal at the same moment the later one can fail and needs a second
    /// try: the first made the record longer than the later one's trial run wrote it.
    pub fn add_name(e: &Env, by: Address, fingerprint: String) -> Result<(), Error> {
        by.require_auth();
        let fingerprint = read_fingerprint(e, &fingerprint)?;
        let mut seal = seal_of(e, &fingerprint).ok_or(Error::NoSuchSeal)?;
        // At most 20 names, so this look through the list is short.
        if seal.by == by || seal.names.iter().any(|name| name.wallet == by) {
            return Err(Error::AlreadyBeside);
        }
        if seal.names.len() >= MOST_NAMES {
            return Err(Error::NamesFull);
        }
        seal.names.push_back(NameBeside {
            wallet: by.clone(),
            added_at: e.ledger().timestamp(),
        });
        keep(e, &DataKey::SealRecord(fingerprint.clone()), &seal);
        keep_contract(e);

        NameAdded {
            fingerprint,
            wallet: by,
            names: seal.names.len(),
        }
        .publish(e);
        Ok(())
    }

    /// Anyone: the seal of a fingerprint, with the names beside it, or nothing.
    pub fn find(e: &Env, fingerprint: String) -> Result<Option<Seal>, Error> {
        Ok(seal_of(e, &read_fingerprint(e, &fingerprint)?))
    }

    /// Anyone: how many seals there are.
    pub fn total(e: &Env) -> u32 {
        e.storage().instance().get(&DataKey::SealTotal).unwrap_or(0)
    }

    /// Anyone: the seals of `wallet`, newest first, at most `most` and never more than 20.
    /// `before` is a place in the wallet's own list: only older seals are answered. Any
    /// number above its count starts at the newest.
    pub fn seals_of(e: &Env, wallet: Address, before: u32, most: u32) -> WalletSeals {
        let count = seal_count(e, &wallet);
        // Places start at 1, so this many seals are older than `before`.
        let older = before.saturating_sub(1).min(count);
        let asked = older.min(most.min(MOST_SEALS_ASKED));
        let mut seals = Vec::new(e);
        for back in 0..asked {
            let place = DataKey::WalletSealAt(wallet.clone(), older - back);
            let fingerprint: BytesN<32> = e.storage().persistent().get(&place).unwrap();
            seals.push_back(seal_of(e, &fingerprint).unwrap());
        }
        let next_before = if older > asked { older - asked + 1 } else { 0 };
        WalletSeals {
            count,
            seals,
            next_before,
        }
    }
}

/// The 32 bytes that 64 characters of 0 to 9 and a to f write. A capital letter
/// is refused, so that one fingerprint has one spelling.
fn read_fingerprint(e: &Env, text: &String) -> Result<BytesN<32>, Error> {
    let mut letters = [0u8; 64];
    if text.len() != 64 {
        return Err(Error::FingerprintNotValid);
    }
    text.copy_into_slice(&mut letters);
    let mut bytes = [0u8; 32];
    for (at, byte) in bytes.iter_mut().enumerate() {
        *byte = hex_digit(letters[2 * at])? * 16 + hex_digit(letters[2 * at + 1])?;
    }
    Ok(BytesN::from_array(e, &bytes))
}

fn hex_digit(letter: u8) -> Result<u8, Error> {
    match letter {
        b'0'..=b'9' => Ok(letter - b'0'),
        b'a'..=b'f' => Ok(letter - b'a' + 10),
        _ => Err(Error::FingerprintNotValid),
    }
}

fn seal_of(e: &Env, fingerprint: &BytesN<32>) -> Option<Seal> {
    e.storage()
        .persistent()
        .get(&DataKey::SealRecord(fingerprint.clone()))
}

fn seal_count(e: &Env, wallet: &Address) -> u32 {
    e.storage()
        .persistent()
        .get(&DataKey::WalletSealCount(wallet.clone()))
        .unwrap_or(0)
}

/// Writes one record and tops its life up to 30 days.
fn keep<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(e: &Env, key: &DataKey, value: &V) {
    e.storage().persistent().set(key, value);
    e.storage()
        .persistent()
        .extend_ttl(key, RECORD_TOP_UP_BELOW, RECORD_KEEP);
}

/// Tops the contract's own life up, at most once a day and to a week.
fn keep_contract(e: &Env) {
    e.storage()
        .instance()
        .extend_ttl(CONTRACT_TOP_UP_BELOW, CONTRACT_KEEP);
}
