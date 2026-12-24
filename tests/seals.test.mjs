/**
 * `lib/stellar/seals.ts` against the stand-in network: each reading is one
 * call, every part of an answer is checked for its shape, and each change is
 * the call it says, signed by the wallet it names.
 */

import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { test } from 'node:test';

import { Address } from '@stellar/stellar-sdk';

import { browser, standInNetwork } from './fixtures/press/page.mjs';
import { SEALED_AT, bytes, list, nameAnswer, nothing, record, sealAnswer, sealsOfAnswer, text, u32 } from './fixtures/press/answers.mjs';
import {
  CONTRACT_ID,
  ENDPOINTS,
  FRIEND,
  WALLET,
  captureConsole,
  installFakeNetwork,
  invocationOf,
  readBack,
  scAddress,
  scU64,
  simulationError,
  simulationSuccess,
} from './fixtures/stellar/fake-network.mjs';

const { LONGEST_LABEL, MOST_NAMES, SEALS_ASKED, SEAL_REFUSALS, addName, isFingerprint, labelBytes, readSeal, readSealsOf, readTotal, readableLabel, sealFile } =
  await import('../lib/stellar/seals.ts');

const ADA = WALLET.publicKey();
const BO = FRIEND.publicKey();
const ABC = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
const OTHER = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

/** Asks once and gives back the answer and the calls that the network was asked, their values as the SDK writes them. */
async function asked(answer, ask) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  const calls = [];
  network.rpc('simulateTransaction', ({ transaction }) => {
    const { name, args, contract } = invocationOf(readBack(transaction));
    assert.equal(contract, CONTRACT_ID);
    calls.push([name, ...args.map((value) => value.toXDR('base64'))]);
    return answer;
  });
  try {
    return { reading: await ask(), calls };
  } finally {
    quiet.restore();
    network.restore();
    assert.deepEqual(quiet.seen, []);
    assert.deepEqual(network.unexpected, []);
  }
}

const find = (value) => asked(simulationSuccess(value), () => readSeal(CONTRACT_ID, ABC, ENDPOINTS));
const base64 = (...values) => values.map((value) => value.toXDR('base64'));

test('a file’s seal is one call of `find`, in the page’s own names', async () => {
  const { reading, calls } = await find(sealAnswer({ number: 7, fingerprint: ABC, by: ADA, label: 'Köprü planı', names: [BO] }));
  assert.deepEqual(reading, {
    ok: true,
    seal: {
      number: 7,
      fingerprint: ABC,
      by: ADA,
      sealedAt: new Date('2026-12-01T09:00:00Z'),
      label: 'Köprü planı',
      names: [{ wallet: BO, addedAt: new Date('2026-12-01T09:01:00Z') }],
    },
  });
  assert.deepEqual(calls, [['find', ...base64(text(ABC))]]);
});

test('no seal is an ordinary answer', async () => {
  assert.deepEqual((await find(nothing)).reading, { ok: true, seal: null });
});

test('an answer of any other shape is `unexpected-answer`', async () => {
  const good = { fingerprint: ABC, by: ADA };
  const wrong = {
    'not a record': u32(1),
    'another file’s seal': sealAnswer({ fingerprint: OTHER, by: ADA }),
    'number 0': sealAnswer({ ...good, number: 0 }),
    'a number as text': sealAnswer(good, { number: text('1') }),
    'a fingerprint of 31 bytes': sealAnswer(good, { fingerprint: bytes(ABC.slice(2)) }),
    'a fingerprint as text': sealAnswer(good, { fingerprint: text(ABC) }),
    'a wallet as text': sealAnswer(good, { by: text('Ada') }),
    'time 0': sealAnswer({ ...good, sealedAt: 0 }),
    'a time past every calendar': sealAnswer({ ...good, sealedAt: 8_640_000_000_001 }),
    'a label too long': sealAnswer({ ...good, label: 'a'.repeat(LONGEST_LABEL + 1) }),
    'names that are no list': sealAnswer(good, { names: u32(0) }),
    'a name with no time': sealAnswer(good, { names: list([record({ wallet: scAddress(BO) })]) }),
    'a name that is no wallet': sealAnswer(good, { names: list([record({ wallet: text('Bo'), added_at: scU64(SEALED_AT) })]) }),
    'too many names': sealAnswer(good, { names: list(Array.from({ length: MOST_NAMES + 1 }, () => nameAnswer(BO))) }),
  };
  for (const [what, value] of Object.entries(wrong)) {
    assert.deepEqual((await find(value)).reading, { ok: false, reason: 'unexpected-answer' }, what);
  }
  // Each limit exactly on it is good.
  const full = await find(sealAnswer({ ...good, label: 'a'.repeat(LONGEST_LABEL), names: Array.from({ length: MOST_NAMES }, () => BO), sealedAt: 8_640_000_000_000 }));
  assert.equal(full.reading.seal?.names.length, MOST_NAMES);
});

test('a label that is no text hides no seal: whoever comes first may write any bytes', async () => {
  // Bytes that are no text, zeros, and the mark some files begin with, which reads as nothing at all.
  for (const raw of [Buffer.alloc(LONGEST_LABEL, 0xff), Buffer.alloc(LONGEST_LABEL), Buffer.from('efbbbf', 'hex')]) {
    const { reading } = await find(sealAnswer({ fingerprint: ABC, by: BO }, { label: text(raw) }));
    assert.equal(reading.seal?.by, BO, raw.toString('hex'));
  }
});

test('what is not a fingerprint is never sent', async () => {
  for (const wrong of ['', ABC.slice(1), `${ABC}0`, ABC.toUpperCase(), `${ABC.slice(1)}g`, `${ABC}\n`]) {
    assert.equal(isFingerprint(wrong), false);
    const { reading, calls } = await asked(simulationSuccess(nothing), () => readSeal(CONTRACT_ID, wrong, ENDPOINTS));
    assert.deepEqual([reading, calls], [{ ok: false, reason: 'invalid-value' }, []]);
  }
});

test('the total is one number', async () => {
  const total = (value) => asked(simulationSuccess(value), () => readTotal(CONTRACT_ID, ENDPOINTS));
  assert.deepEqual(await total(u32(12)), { reading: { ok: true, total: 12 }, calls: [['total']] });
  assert.deepEqual((await total(text('12'))).reading, { ok: false, reason: 'unexpected-answer' });
});

test('a wallet’s seals come newest first, and `next` asks for the following part', async () => {
  const mine = (number) => sealAnswer({ number, fingerprint: ABC, by: ADA });
  const of = (value, ...from) => asked(simulationSuccess(value), () => readSealsOf(CONTRACT_ID, ADA, from[0], ENDPOINTS));

  const first = await of(sealsOfAnswer({ count: 12, seals: [mine(30), mine(9)], nextBefore: 3 }));
  assert.equal(first.reading.count, 12);
  assert.deepEqual(first.reading.seals.map((seal) => seal.number), [30, 9]);
  assert.equal(first.reading.next, 3);
  assert.deepEqual(first.calls, [['seals_of', ...base64(scAddress(ADA), u32(4_294_967_295), u32(SEALS_ASKED))]]);

  const last = await of(sealsOfAnswer({ count: 12, seals: [mine(2)] }), 3);
  assert.equal(last.reading.next, null);
  assert.deepEqual(last.calls[0].slice(2, 3), base64(u32(3)));
  assert.deepEqual((await of(sealsOfAnswer({ count: 0, seals: [] }))).reading, { ok: true, count: 0, seals: [], next: null });

  const wrong = {
    'another wallet’s seal': sealsOfAnswer({ count: 1, seals: [sealAnswer({ fingerprint: ABC, by: BO })] }),
    'oldest first': sealsOfAnswer({ count: 2, seals: [mine(1), mine(2)] }),
    'one seal twice': sealsOfAnswer({ count: 2, seals: [mine(1), mine(1)] }),
    'more seals than the count': sealsOfAnswer({ count: 1, seals: [mine(2), mine(1)] }),
    'more than was asked': sealsOfAnswer({ count: 99, seals: Array.from({ length: SEALS_ASKED + 1 }, (_, back) => mine(90 - back)) }),
    'no list': record({ count: u32(1), next_before: u32(0) }),
  };
  for (const [what, value] of Object.entries(wrong)) {
    assert.deepEqual((await of(value)).reading, { ok: false, reason: 'unexpected-answer' }, what);
  }
  // A `next` that does not go back would ask for the same part for ever.
  assert.deepEqual((await of(sealsOfAnswer({ count: 12, seals: [], nextBefore: 3 }), 3)).reading, { ok: false, reason: 'unexpected-answer' });
});

test('a seal and a name are each one call, signed once by the wallet they name', async () => {
  const seen = [];
  const network = standInNetwork(({ name, args }) => {
    seen.push([name, ...args.map((value) => value.toXDR('base64'))]);
    return name === 'seal' ? u32(1) : nothing;
  });
  try {
    browser().openTab();
    const sealed = await sealFile(CONTRACT_ID, ADA, ABC, 'Köprü planı');
    const added = await addName(CONTRACT_ID, ADA, OTHER);
    assert.deepEqual([sealed.ok, added.ok], [true, true]);
    assert.deepEqual(network.state.landed, ['seal', 'add_name']);
    assert.equal(network.state.approvals, 2);
    assert.deepEqual(seen[0], ['seal', ...base64(new Address(ADA).toScVal(), text(ABC), text('Köprü planı'))]);
    assert.deepEqual(seen.at(-1), ['add_name', ...base64(new Address(ADA).toScVal(), text(OTHER))]);
  } finally {
    network.restore();
  }
});

test('a refusal keeps the contract’s own number', async () => {
  for (const code of Object.values(SEAL_REFUSALS)) {
    const { reading } = await asked(simulationError(`Error(Contract, #${code})`), () => readSeal(CONTRACT_ID, ABC, ENDPOINTS));
    assert.deepEqual(reading, { ok: false, reason: 'call-refused', code });
  }
});

test('a label is counted in bytes, and shown without what cannot be seen', () => {
  assert.equal(labelBytes('plan'), 4);
  assert.equal(labelBytes('ş'.repeat(30)), LONGEST_LABEL);
  assert.equal(readableLabel('Köprü  planı'), 'Köprü planı');
  assert.equal(readableLabel('a\u202Eb\u0000c\nd\u200B'), 'a b c d');
  assert.equal(readableLabel('\u200B \u2060\u200D'), '');
  // Hindi and joined pictures are written with characters of this kind.
  assert.equal(readableLabel('क्\u200Dष 👩\u200D🔬'), 'क्\u200Dष 👩\u200D🔬');
});
