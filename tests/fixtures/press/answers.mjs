/** What the stand-in test network answers to this app's own questions; `state.landed` names the calls that went through. */

import { Buffer } from 'node:buffer';

import { xdr } from '@stellar/stellar-sdk';

import { scAddress, scU64 } from '../stellar/fake-network.mjs';

export const u32 = (value) => xdr.ScVal.scvU32(value);
export const text = (value) => xdr.ScVal.scvString(value);
export const list = (values) => xdr.ScVal.scvVec(values);
export const bytes = (hex) => xdr.ScVal.scvBytes(Buffer.from(hex, 'hex'));
export const nothing = xdr.ScVal.scvVoid();
/** A record as a contract answers it: its names in order. */
export const record = (fields) =>
  xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((name) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val: fields[name] })),
  );
export const times = (state, name) => state.landed.filter((landed) => landed === name).length;

/** 1 December 2026, 09:00 UTC, in the network's seconds. */
export const SEALED_AT = 1_796_115_600;

export const nameAnswer = (wallet, addedAt = SEALED_AT + 60) => record({ wallet: scAddress(wallet), added_at: scU64(addedAt) });

/** One seal as the contract answers it. `parts` replaces parts of the answer. */
export const sealAnswer = ({ number = 1, fingerprint, by, sealedAt = SEALED_AT, label = 'Bridge plan', names = [] }, parts = {}) =>
  record({
    number: u32(number),
    fingerprint: bytes(fingerprint),
    by: scAddress(by),
    sealed_at: scU64(sealedAt),
    label: text(label),
    names: list(names.map((wallet) => nameAnswer(wallet))),
    ...parts,
  });

/** `seals_of`'s answer. */
export const sealsOfAnswer = ({ count, seals, nextBefore = 0 }) => record({ count: u32(count), seals: list(seals), next_before: u32(nextBefore) });
