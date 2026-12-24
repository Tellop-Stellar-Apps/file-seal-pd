/**
 * The app's calls to its `seals` contract (`contracts/seals/`): a public list
 * of file fingerprints, who sealed each one first, and when.
 *
 *  - Readings, one call each and nothing signed: {@link readSeal} (by a file's
 *    fingerprint), {@link readTotal} and {@link readSealsOf} (one wallet's own
 *    seals, in parts).
 *  - Changes, signed in the connected wallet: {@link sealFile} and {@link addName}.
 *
 * Every answer from the network is checked for its shape; any other shape is
 * `unexpected-answer`. A label is another person's words, so it is only ever
 * plain text: {@link readableLabel} takes out what cannot be seen.
 */

import { changeContract } from './change.ts';
import type { ChangeEnd, OnStage } from './change.ts';
import { readContract } from './contract.ts';
import type { ContractArgument, ContractReading } from './contract.ts';
import { isRecord } from './http.ts';
import { isAccountAddress, isContractAddress } from './network.ts';
import type { Endpoints, StellarProblem } from './network.ts';

/** The contract's own numbers for its refusals. */
export const SEAL_REFUSALS = Object.freeze({
  fingerprintNotValid: 900,
  labelLength: 901,
  alreadySealed: 902,
  noSuchSeal: 903,
  alreadyBeside: 904,
  namesFull: 905,
});

/** The longest label, in bytes: {@link labelBytes} counts them. */
export const LONGEST_LABEL = 60;
/** The most wallets beside one seal. */
export const MOST_NAMES = 20;
/** How many of a wallet's seals the page asks for at a time; the contract answers at most 20. */
export const SEALS_ASKED = 10;

/** The largest number the contract can hold, which is also where a wallet's newest seal is asked from. */
const LARGEST = 4_294_967_295;
/** The latest time a `Date` can hold, in seconds. */
const LATEST_SECOND = BigInt(8_640_000_000_000);

/** A wallet beside a seal, and when it added its name. */
export type NameBeside = { readonly wallet: string; readonly addedAt: Date };

export type Seal = {
  /** 1 for the contract's first seal. */
  readonly number: number;
  /** 64 characters of 0 to 9 and a to f. */
  readonly fingerprint: string;
  /** The wallet that sealed it. */
  readonly by: string;
  /** The network's own time. */
  readonly sealedAt: Date;
  readonly label: string;
  readonly names: readonly NameBeside[];
};

export type SealsProblem = { readonly ok: false; readonly reason: StellarProblem; readonly code?: number };
/** `seal` is `null` when nothing has this fingerprint: an ordinary answer. */
export type SealReading = { readonly ok: true; readonly seal: Seal | null } | SealsProblem;
export type TotalReading = { readonly ok: true; readonly total: number } | SealsProblem;
export type SealsOfReading =
  | {
      readonly ok: true;
      /** How many seals the wallet has in all. */
      readonly count: number;
      /** Newest first. */
      readonly seals: readonly Seal[];
      /** What to ask `readSealsOf` for the next part, or `null` after the last one. */
      readonly next: number | null;
    }
  | SealsProblem;

const UNEXPECTED: SealsProblem = Object.freeze({ ok: false, reason: 'unexpected-answer' });

function problemOf(answer: Extract<ContractReading, { readonly ok: false }>): SealsProblem {
  return answer.code === undefined ? { ok: false, reason: answer.reason } : { ok: false, reason: answer.reason, code: answer.code };
}

/** Whether `text` is a fingerprint as the contract takes it. */
export function isFingerprint(text: string): boolean {
  return /^[0-9a-f]{64}$/u.test(text);
}

/** How many bytes a label takes: a letter such as "ş" takes two, a small picture four or more. */
export function labelBytes(label: string): number {
  return new TextEncoder().encode(label).length;
}

/**
 * A label without the characters nobody can see, which could hide or turn round
 * the words beside it. Two of them stay, because some languages and pictures
 * are written with them. A label with nothing to see is empty.
 */
export function readableLabel(label: string): string {
  const shown = label.replace(/[\p{Cc}\p{Zl}\p{Zp}]|(?![\u200C\u200D])\p{Cf}/gu, ' ').replace(/\s+/gu, ' ').trim();
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(shown) ? shown : '';
}

/* ------------------------------------------------------------------------ */
/* Shapes                                                                   */
/* ------------------------------------------------------------------------ */

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= LARGEST;
}

const isAddress = (value: unknown): value is string => isAccountAddress(value) || isContractAddress(value);

function timeFrom(value: unknown): Date | null {
  return typeof value === 'bigint' && value > BigInt(0) && value <= LATEST_SECOND ? new Date(Number(value) * 1000) : null;
}

function fingerprintFrom(value: unknown): string | null {
  return value instanceof Uint8Array && value.length === 32 ? Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('') : null;
}

function nameFrom(value: unknown): NameBeside | null {
  if (!isRecord(value) || !isAddress(value.wallet)) return null;
  const addedAt = timeFrom(value.added_at);
  return addedAt === null ? null : { wallet: value.wallet, addedAt };
}

function sealFrom(value: unknown): Seal | null {
  if (!isRecord(value)) return null;
  const { number, by, label } = value;
  const fingerprint = fingerprintFrom(value.fingerprint);
  const sealedAt = timeFrom(value.sealed_at);
  if (!isCount(number) || number === 0 || !isAddress(by) || fingerprint === null || sealedAt === null) return null;
  // 60 bytes are never more than 60 characters, and some bytes read as none.
  if (typeof label !== 'string' || label.length > LONGEST_LABEL) return null;
  if (!Array.isArray(value.names) || value.names.length > MOST_NAMES) return null;
  const names: NameBeside[] = [];
  for (const item of value.names) {
    const name = nameFrom(item);
    if (name === null) return null;
    names.push(name);
  }
  return { number, fingerprint, by, sealedAt, label, names };
}

const address = (value: string): ContractArgument => ({ type: 'address', value });
const text = (value: string): ContractArgument => ({ type: 'string', value });
const count = (value: number): ContractArgument => ({ type: 'u32', value: BigInt(value) });

/* ------------------------------------------------------------------------ */
/* Readings                                                                 */
/* ------------------------------------------------------------------------ */

/** The seal of the file with this fingerprint, or `null` when it has none. */
export async function readSeal(contractId: string, fingerprint: string, endpoints?: Endpoints): Promise<SealReading> {
  if (!isFingerprint(fingerprint)) return { ok: false, reason: 'invalid-value' };
  const reading = await readContract(contractId, 'find', [text(fingerprint)], endpoints);
  if (!reading.ok) return problemOf(reading);
  if (reading.value === null || reading.value === undefined) return { ok: true, seal: null };
  const seal = sealFrom(reading.value);
  return seal === null || seal.fingerprint !== fingerprint ? UNEXPECTED : { ok: true, seal };
}

/** How many seals the contract holds. */
export async function readTotal(contractId: string, endpoints?: Endpoints): Promise<TotalReading> {
  const reading = await readContract(contractId, 'total', [], endpoints);
  if (!reading.ok) return problemOf(reading);
  return isCount(reading.value) ? { ok: true, total: reading.value } : UNEXPECTED;
}

/** The seals that `wallet` made, newest first, {@link SEALS_ASKED} at a time. `before` is an earlier answer's `next`. */
export async function readSealsOf(contractId: string, wallet: string, before: number = LARGEST, endpoints?: Endpoints): Promise<SealsOfReading> {
  if (!isAddress(wallet)) return { ok: false, reason: 'invalid-address' };
  if (!isCount(before)) return { ok: false, reason: 'invalid-value' };
  const reading = await readContract(contractId, 'seals_of', [address(wallet), count(before), count(SEALS_ASKED)], endpoints);
  if (!reading.ok) return problemOf(reading);
  const answer = reading.value;
  if (!isRecord(answer) || !isCount(answer.count) || !isCount(answer.next_before) || answer.next_before >= before) return UNEXPECTED;
  if (!Array.isArray(answer.seals) || answer.seals.length > Math.min(SEALS_ASKED, answer.count)) return UNEXPECTED;
  const seals: Seal[] = [];
  for (const item of answer.seals) {
    const seal = sealFrom(item);
    const newer = seals.at(-1);
    if (seal === null || seal.by !== wallet || (newer !== undefined && seal.number >= newer.number)) return UNEXPECTED;
    seals.push(seal);
  }
  return { ok: true, count: answer.count, seals, next: answer.next_before === 0 ? null : answer.next_before };
}

/* ------------------------------------------------------------------------ */
/* Changes                                                                  */
/* ------------------------------------------------------------------------ */

/** Seals a fingerprint from `wallet`. The first seal stays: a fingerprint that has one is refused as `alreadySealed`. */
export function sealFile(contractId: string, wallet: string, fingerprint: string, label: string, onStage?: OnStage, endpoints?: Endpoints): Promise<ChangeEnd> {
  return changeContract(contractId, 'seal', [address(wallet), text(fingerprint), text(label)], wallet, onStage, endpoints);
}

/** Adds `wallet`'s name beside a seal that another wallet made. */
export function addName(contractId: string, wallet: string, fingerprint: string, onStage?: OnStage, endpoints?: Endpoints): Promise<ChangeEnd> {
  return changeContract(contractId, 'add_name', [address(wallet), text(fingerprint)], wallet, onStage, endpoints);
}
