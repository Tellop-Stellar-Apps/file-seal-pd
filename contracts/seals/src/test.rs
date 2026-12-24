extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{
        storage::Persistent as _, Address as _, Deployer as _, EnvTestConfig, Events as _,
        Ledger as _, MockAuth, MockAuthInvoke,
    },
    vec,
    xdr::{self, WriteXdr as _},
    Env, Event as _, IntoVal,
};
use std::string::String as Text;
use std::vec::Vec as List;

/// 1 December 2026, 09:00 UTC.
const START: u64 = 1_796_115_600;

/// The fingerprints of an empty file and of a file that holds "abc".
const EMPTY: &str = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const ABC: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

/// A published contract. Nothing is signed for unless a test says so.
fn unsigned() -> (Env, SealsClient<'static>) {
    // No snapshot files.
    let e = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.ledger().set_timestamp(START);
    let id = e.register(Seals, ());
    let seals = SealsClient::new(&e, &id);
    (e, seals)
}

/// The same, with every signature given.
fn signed() -> (Env, SealsClient<'static>) {
    let (e, seals) = unsigned();
    e.mock_all_auths();
    (e, seals)
}

fn text(e: &Env, words: &str) -> String {
    String::from_str(e, words)
}

/// A fingerprint of its own for each number.
fn print(e: &Env, number: u32) -> String {
    text(e, &std::format!("{number:064x}"))
}

/// The numbers of the seals in an answer, in its order.
fn numbers(answer: &WalletSeals) -> List<u32> {
    answer.seals.iter().map(|seal| seal.number).collect()
}

#[test]
fn a_seal_keeps_who_when_and_the_label() {
    let (e, seals) = signed();
    let ada = Address::generate(&e);
    assert_eq!(seals.total(), 0);
    assert_eq!(seals.find(&text(&e, ABC)), None);

    assert_eq!(
        seals.seal(&ada, &text(&e, ABC), &text(&e, "Bridge plan, version 3")),
        1
    );
    let kept = seals.find(&text(&e, ABC)).unwrap();
    assert_eq!(
        kept,
        Seal {
            number: 1,
            fingerprint: BytesN::from_array(
                &e,
                &[
                    0xba, 0x78, 0x16, 0xbf, 0x8f, 0x01, 0xcf, 0xea, 0x41, 0x41, 0x40, 0xde, 0x5d,
                    0xae, 0x22, 0x23, 0xb0, 0x03, 0x61, 0xa3, 0x96, 0x17, 0x7a, 0x9c, 0xb4, 0x10,
                    0xff, 0x61, 0xf2, 0x00, 0x15, 0xad,
                ]
            ),
            by: ada,
            sealed_at: START,
            label: text(&e, "Bridge plan, version 3"),
            names: vec![&e],
        }
    );
    assert_eq!(seals.total(), 1);
}

#[test]
fn the_first_seal_stays_whoever_seals_the_same_file_again() {
    let (e, seals) = signed();
    let (ada, bo) = (Address::generate(&e), Address::generate(&e));
    seals.seal(&ada, &text(&e, ABC), &text(&e, "Mine"));
    let first = seals.find(&text(&e, ABC)).unwrap();

    e.ledger().set_timestamp(START + 1);
    for wallet in [&bo, &ada] {
        assert_eq!(
            seals.try_seal(wallet, &text(&e, ABC), &text(&e, "No, mine")),
            Err(Ok(Error::AlreadySealed))
        );
    }
    assert_eq!(seals.find(&text(&e, ABC)).unwrap(), first);
    assert_eq!(seals.total(), 1);
    assert_eq!(seals.seals_of(&bo, &u32::MAX, &20).count, 0);
    assert_eq!(seals.seals_of(&ada, &u32::MAX, &20).count, 1);
}

#[test]
fn a_seal_that_slept_past_its_life_is_still_the_first_one() {
    let (e, seals) = signed();
    let (ada, bo) = (Address::generate(&e), Address::generate(&e));
    seals.seal(&ada, &text(&e, ABC), &text(&e, "Mine"));
    let first = seals.find(&text(&e, ABC)).unwrap();

    // Two days past the 30 that its record was given.
    e.ledger().set_sequence_number(RECORD_KEEP + 2 * DAY);
    e.ledger().set_timestamp(START + 32 * 86_400);
    assert_eq!(seals.find(&text(&e, ABC)).unwrap(), first);
    assert_eq!(
        seals.try_seal(&bo, &text(&e, ABC), &text(&e, "Mine now")),
        Err(Ok(Error::AlreadySealed))
    );
    assert_eq!(seals.find(&text(&e, ABC)).unwrap(), first);
}

#[test]
fn a_fingerprint_is_64_small_hex_characters() {
    let (e, seals) = signed();
    let ada = Address::generate(&e);
    let label = text(&e, "Plan");
    let not_valid: [Text; 9] = [
        Text::new(),
        ABC[..63].into(),
        std::format!("{ABC}0"),
        std::format!("{ABC}{ABC}"),
        ABC.to_uppercase(),
        // One wrong character, first and last: just outside 0-9 and a-f, and a space.
        std::format!("/{}", &ABC[1..]),
        std::format!("{}:", &ABC[..63]),
        std::format!("{}g", &ABC[..63]),
        std::format!(" {}", &ABC[1..]),
    ];
    for wrong in &not_valid {
        let wrong = text(&e, wrong);
        let refused = Err(Ok(Error::FingerprintNotValid));
        assert_eq!(seals.try_seal(&ada, &wrong, &label), refused);
        assert_eq!(seals.try_find(&wrong), Err(Ok(Error::FingerprintNotValid)));
        assert_eq!(
            seals.try_add_name(&ada, &wrong),
            Err(Ok(Error::FingerprintNotValid))
        );
    }
    assert_eq!(seals.total(), 0);
    // The smallest and the largest are both good.
    seals.seal(&ada, &text(&e, &"0".repeat(64)), &label);
    seals.seal(&ada, &text(&e, &"f".repeat(64)), &label);
    let largest = seals.find(&text(&e, &"f".repeat(64))).unwrap();
    assert_eq!(largest.fingerprint, BytesN::from_array(&e, &[0xff; 32]));
}

/// The records that a call keeps, how long each is then, and how many bytes the network counts for it.
fn written(e: &Env, call: impl FnOnce()) -> (List<(xdr::LedgerKey, usize)>, u32) {
    let stored = || {
        let kept = e.host().get_stored_entries().unwrap().into_iter();
        // What is not persistent is the network's own note of a signature.
        kept.filter_map(|(key, entry)| match (&*key, entry) {
            (xdr::LedgerKey::ContractData(record), Some((entry, _)))
                if record.durability == xdr::ContractDataDurability::Persistent =>
            {
                Some(((*key).clone(), entry.to_xdr(xdr::Limits::none()).unwrap()))
            }
            _ => None,
        })
        .collect::<List<_>>()
    };
    let before = stored();
    call();
    let bytes = e.cost_estimate().resources().write_bytes;
    let changed = stored().into_iter().filter(|now| !before.contains(now));
    (
        changed.map(|(key, entry)| (key, entry.len())).collect(),
        bytes,
    )
}

/// The network lets a change write only the records that its trial run named, and no more bytes than it did. While
/// a person looks at the wallet, others seal: the seal must then need exactly what its trial run needed.
#[test]
fn a_seal_needs_the_same_records_when_others_sealed_after_its_trial_run() {
    let ada_seals = |others: u32| {
        let (e, seals) = signed();
        // The same wallets in each run.
        let (ada, bo) = (Address::generate(&e), Address::generate(&e));
        seals.seal(&ada, &print(&e, 1), &text(&e, "Before"));
        for number in 0..others {
            seals.seal(&bo, &print(&e, 100 + number), &text(&e, "Meanwhile"));
        }
        let mut number = 0;
        let needs = written(&e, || {
            number = seals.seal(&ada, &print(&e, 2), &text(&e, "Plan"));
        });
        (needs, number)
    };
    let (trial, shown) = ada_seals(0);
    // The seal, the wallet's place and count, and the contract with its total.
    assert_eq!((trial.0.len(), shown), (4, 2));
    for others in [1, 300] {
        let (later, number) = ada_seals(others);
        assert_eq!(later, trial, "{others} sealed first");
        assert_eq!(number, shown + others);
    }
}

#[test]
fn a_label_has_1_to_60_bytes() {
    let (e, seals) = signed();
    let ada = Address::generate(&e);
    let good = ["a".repeat(1), "a".repeat(60), "ş".repeat(30)];
    let wrong = [
        "".into(),
        "a".repeat(61),
        std::format!("{}a", "ş".repeat(30)),
    ];
    for label in &wrong {
        assert_eq!(
            seals.try_seal(&ada, &text(&e, ABC), &text(&e, label)),
            Err(Ok(Error::LabelLength))
        );
    }
    assert_eq!(seals.total(), 0);
    for (at, label) in good.iter().enumerate() {
        seals.seal(&ada, &print(&e, at as u32), &text(&e, label));
        assert_eq!(
            seals.find(&print(&e, at as u32)).unwrap().label,
            text(&e, label)
        );
    }
}

#[test]
fn a_seal_and_a_name_need_the_signature_of_the_wallet_they_name() {
    let (e, seals) = unsigned();
    let (ada, eve) = (Address::generate(&e), Address::generate(&e));
    let (file, label) = (text(&e, ABC), text(&e, "Plan"));

    // Nobody signed.
    assert!(seals.try_seal(&ada, &file, &label).is_err());
    // Eve signed, for a seal in Ada's name.
    let as_eve = MockAuth {
        address: &eve,
        invoke: &MockAuthInvoke {
            contract: &seals.address,
            fn_name: "seal",
            args: (&ada, &file, &label).into_val(&e),
            sub_invokes: &[],
        },
    };
    assert!(seals
        .mock_auths(&[as_eve])
        .try_seal(&ada, &file, &label)
        .is_err());
    assert_eq!(seals.total(), 0);

    e.mock_all_auths();
    seals.seal(&ada, &file, &label);
    // The one signature asked for is the sealer's own.
    let asked = e.auths();
    assert_eq!((asked.len(), &asked[0].0), (1, &ada));

    let bo = Address::generate(&e);
    let as_eve = MockAuth {
        address: &eve,
        invoke: &MockAuthInvoke {
            contract: &seals.address,
            fn_name: "add_name",
            args: (&bo, &file).into_val(&e),
            sub_invokes: &[],
        },
    };
    assert!(seals
        .mock_auths(&[as_eve])
        .try_add_name(&bo, &file)
        .is_err());
    assert_eq!(seals.find(&file).unwrap().names.len(), 0);
}

#[test]
fn another_wallet_stands_beside_a_seal_once() {
    let (e, seals) = signed();
    let (ada, bo) = (Address::generate(&e), Address::generate(&e));
    let file = text(&e, ABC);
    assert_eq!(seals.try_add_name(&bo, &file), Err(Ok(Error::NoSuchSeal)));
    seals.seal(&ada, &file, &text(&e, "Plan"));
    let before = seals.find(&file).unwrap();

    e.ledger().set_timestamp(START + 60);
    seals.add_name(&bo, &file);
    let after = seals.find(&file).unwrap();
    // The name is added with its own time, and nothing else of the seal changed.
    assert_eq!(
        after,
        Seal {
            names: vec![
                &e,
                NameBeside {
                    wallet: bo.clone(),
                    added_at: START + 60
                }
            ],
            ..before
        }
    );

    e.ledger().set_timestamp(START + 120);
    for wallet in [&bo, &ada] {
        assert_eq!(
            seals.try_add_name(wallet, &file),
            Err(Ok(Error::AlreadyBeside))
        );
    }
    assert_eq!(seals.find(&file).unwrap(), after);
    // A name beside a seal is not a seal of that wallet's own.
    assert_eq!(seals.seals_of(&bo, &u32::MAX, &20).count, 0);
}

#[test]
fn twenty_names_and_no_more() {
    let (e, seals) = signed();
    let file = text(&e, ABC);
    seals.seal(&Address::generate(&e), &file, &text(&e, "Plan"));
    let wallets: List<Address> = (0..20).map(|_| Address::generate(&e)).collect();
    for wallet in &wallets {
        seals.add_name(wallet, &file);
    }
    assert_eq!(
        seals.try_add_name(&Address::generate(&e), &file),
        Err(Ok(Error::NamesFull))
    );
    // Someone who is there already is told that, not that it is full.
    assert_eq!(
        seals.try_add_name(&wallets[19], &file),
        Err(Ok(Error::AlreadyBeside))
    );
    let kept: List<Address> = seals
        .find(&file)
        .unwrap()
        .names
        .iter()
        .map(|name| name.wallet)
        .collect();
    assert_eq!(kept, wallets);
}

#[test]
fn numbers_start_at_1_and_a_refused_seal_takes_none() {
    let (e, seals) = signed();
    let ada = Address::generate(&e);
    seals.seal(&ada, &text(&e, EMPTY), &text(&e, "One"));
    assert!(seals
        .try_seal(&ada, &text(&e, EMPTY), &text(&e, "Again"))
        .is_err());
    assert_eq!(seals.seal(&ada, &text(&e, ABC), &text(&e, "Two")), 2);
    assert_eq!(seals.find(&text(&e, EMPTY)).unwrap().number, 1);
    assert_eq!(seals.find(&text(&e, ABC)).unwrap().number, 2);
    assert_eq!(seals.total(), 2);
}

#[test]
fn a_wallets_seals_come_newest_first_in_parts() {
    let (e, seals) = signed();
    let (ada, bo) = (Address::generate(&e), Address::generate(&e));
    // Ada's are the odd numbers 1 to 45, Bo's the even ones: 23 and 22 seals.
    for number in 1..=45u32 {
        let wallet = if number % 2 == 1 { &ada } else { &bo };
        assert_eq!(
            seals.seal(wallet, &print(&e, number), &text(&e, "Plan")),
            number
        );
    }

    let first = seals.seals_of(&ada, &u32::MAX, &20);
    assert_eq!(first.count, 23);
    assert_eq!(
        numbers(&first),
        (0..20).map(|back| 45 - 2 * back).collect::<List<u32>>()
    );
    assert_eq!(first.next_before, 4);
    let last = seals.seals_of(&ada, &first.next_before, &20);
    assert_eq!((numbers(&last), last.next_before), (std::vec![5, 3, 1], 0));

    // More than 20 asked is 20, fewer is what was asked, and none is none.
    assert_eq!(
        numbers(&seals.seals_of(&ada, &u32::MAX, &u32::MAX)),
        numbers(&first)
    );
    assert_eq!(numbers(&seals.seals_of(&ada, &u32::MAX, &2)), [45, 43]);
    assert!(seals.seals_of(&ada, &u32::MAX, &0).seals.is_empty());
    // `before` exactly at each edge of the 23 places.
    assert_eq!(numbers(&seals.seals_of(&ada, &24, &1)), [45]);
    assert_eq!(numbers(&seals.seals_of(&ada, &23, &1)), [43]);
    assert_eq!(numbers(&seals.seals_of(&ada, &2, &5)), [1]);
    assert!(seals.seals_of(&ada, &1, &5).seals.is_empty());
    assert!(seals.seals_of(&ada, &0, &5).seals.is_empty());
    // Bo's list holds only Bo's.
    assert_eq!(numbers(&seals.seals_of(&bo, &u32::MAX, &3)), [44, 42, 40]);
    assert_eq!(
        seals.seals_of(&Address::generate(&e), &u32::MAX, &20).count,
        0
    );
}

#[test]
fn every_reading_agrees_after_any_order_of_calls() {
    let (e, seals) = signed();
    let wallets: List<Address> = (0..4).map(|_| Address::generate(&e)).collect();
    // What the contract should hold, kept beside it in plain Rust.
    let mut expected: List<(u32, usize, u64, List<usize>)> = List::new();
    // A small generator with a fixed start, so that each run does the same.
    let mut state: u32 = 7;
    let mut pick = |most: u32| {
        state = state.wrapping_mul(1_103_515_245).wrapping_add(12_345);
        (state >> 16) % most
    };
    for step in 0..400u64 {
        let now = START + step;
        e.ledger().set_timestamp(now);
        let (file, who) = (pick(40), pick(4) as usize);
        let found = expected.iter().position(|seal| seal.0 == file);
        if pick(2) == 0 {
            let sealed = seals.try_seal(&wallets[who], &print(&e, file), &text(&e, "Plan"));
            if found.is_some() {
                assert_eq!(sealed, Err(Ok(Error::AlreadySealed)));
            } else {
                expected.push((file, who, now, List::new()));
                assert_eq!(sealed, Ok(Ok(expected.len() as u32)));
            }
        } else {
            let added = seals.try_add_name(&wallets[who], &print(&e, file));
            match found {
                None => assert_eq!(added, Err(Ok(Error::NoSuchSeal))),
                Some(at) if expected[at].1 == who || expected[at].3.contains(&who) => {
                    assert_eq!(added, Err(Ok(Error::AlreadyBeside)))
                }
                Some(at) => {
                    assert_eq!(added, Ok(Ok(())));
                    expected[at].3.push(who);
                }
            }
        }
    }
    assert!(expected.len() > 30, "the run sealed most of the 40 files");
    assert_eq!(seals.total(), expected.len() as u32);
    for (at, (file, by, sealed_at, names)) in expected.iter().enumerate() {
        let seal = seals.find(&print(&e, *file)).unwrap();
        assert_eq!(seal.number, at as u32 + 1);
        assert_eq!((&seal.by, seal.sealed_at), (&wallets[*by], *sealed_at));
        let beside: List<Address> = seal.names.iter().map(|name| name.wallet).collect();
        assert_eq!(
            beside,
            names
                .iter()
                .map(|who| wallets[*who].clone())
                .collect::<List<Address>>()
        );
    }
    let counts: u32 = wallets
        .iter()
        .map(|wallet| seals.seals_of(wallet, &0, &0).count)
        .sum();
    assert_eq!(counts, seals.total());
}

#[test]
fn each_change_is_told_as_an_event_and_a_refusal_tells_none() {
    let (e, seals) = signed();
    let (ada, bo) = (Address::generate(&e), Address::generate(&e));
    let (file, label) = (text(&e, ABC), text(&e, "Plan"));
    let told = || e.events().all().filter_by_contract(&seals.address);

    seals.seal(&ada, &file, &label);
    let first = told();
    let fingerprint = seals.find(&file).unwrap().fingerprint;
    let sealed = Sealed {
        fingerprint: fingerprint.clone(),
        by: ada,
        number: 1,
        label: label.clone(),
    };
    assert_eq!(first, std::vec![sealed.to_xdr(&e, &seals.address)]);

    seals.add_name(&bo, &file);
    let second = told();
    let added = NameAdded {
        fingerprint,
        wallet: bo.clone(),
        names: 1,
    };
    assert_eq!(second, std::vec![added.to_xdr(&e, &seals.address)]);

    let _ = seals.try_seal(&bo, &file, &label);
    assert_eq!(told(), std::vec![]);
}

#[test]
fn no_call_pays_for_weeks_of_the_contracts_life() {
    let (e, seals) = signed();
    let ada = Address::generate(&e);
    let life = || e.deployer().get_contract_instance_ttl(&seals.address);
    // The publish gave it two weeks.
    assert_eq!(life(), PUBLISH_KEEP);
    // A call right after the publish adds no life, so it pays no rent for it.
    seals.seal(&ada, &print(&e, 1), &text(&e, "One"));
    assert_eq!(life(), PUBLISH_KEEP);
    // A ledger more than six days left: still nothing added.
    e.ledger()
        .set_sequence_number(PUBLISH_KEEP - CONTRACT_TOP_UP_BELOW - 1);
    seals.seal(&ada, &print(&e, 2), &text(&e, "Two"));
    assert_eq!(life(), CONTRACT_TOP_UP_BELOW + 1);
    // Six days left: back to seven, and no more.
    e.ledger()
        .set_sequence_number(PUBLISH_KEEP - CONTRACT_TOP_UP_BELOW);
    seals.add_name(&Address::generate(&e), &print(&e, 2));
    assert_eq!(life(), CONTRACT_KEEP);
}

#[test]
fn a_record_is_kept_30_days_and_topped_up_once_a_day() {
    let (e, seals) = signed();
    let ada = Address::generate(&e);
    seals.seal(&ada, &text(&e, ABC), &text(&e, "One"));
    let fingerprint = seals.find(&text(&e, ABC)).unwrap().fingerprint;
    let life =
        |key: DataKey| e.as_contract(&seals.address, || e.storage().persistent().get_ttl(&key));
    for key in [
        DataKey::SealRecord(fingerprint.clone()),
        DataKey::WalletSealCount(ada.clone()),
        DataKey::WalletSealAt(ada.clone(), 1),
    ] {
        assert_eq!(life(key), RECORD_KEEP);
    }
    // A name less than a day later adds no life to the record; a day later it does.
    e.ledger().set_sequence_number(DAY - 1);
    seals.add_name(&Address::generate(&e), &text(&e, ABC));
    assert_eq!(
        life(DataKey::SealRecord(fingerprint.clone())),
        RECORD_TOP_UP_BELOW + 1
    );
    e.ledger().set_sequence_number(DAY);
    seals.add_name(&Address::generate(&e), &text(&e, ABC));
    assert_eq!(life(DataKey::SealRecord(fingerprint)), RECORD_KEEP);
}
