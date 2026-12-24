/**
 * `lib/fingerprint/sha256.ts` beside Node's own SHA-256: every length around
 * the recipe's blocks, every cut of the bytes into parts, and files.
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { LARGEST_FILE, Sha256, fingerprintOfFile, fingerprintOfText, inFours } from '../lib/fingerprint/sha256.ts';

const nodes = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The same made-up bytes on each run. */
function made(length) {
  const bytes = new Uint8Array(length);
  let state = 7;
  for (let at = 0; at < length; at += 1) {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    bytes[at] = state >>> 16;
  }
  return bytes;
}

test('the standard’s own examples', () => {
  assert.equal(fingerprintOfText(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(fingerprintOfText('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(
    fingerprintOfText('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'),
    '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
  );
});

test('every length from 0 to 260 bytes is what Node works out', () => {
  for (let length = 0; length <= 260; length += 1) {
    const bytes = made(length);
    assert.equal(new Sha256().add(bytes).end(), nodes(bytes), `${length} bytes`);
  }
});

test('a text is its UTF-8 bytes', () => {
  for (const text of ['Köprü planı, sürüm 3', 'ş', '👩‍🔬', 'a'.repeat(1000)]) assert.equal(fingerprintOfText(text), nodes(Buffer.from(text, 'utf8')));
});

test('however the bytes are cut into parts, the fingerprint is the same', () => {
  const bytes = made(200);
  const whole = nodes(bytes);
  for (let first = 0; first <= 130; first += 1) {
    for (const second of [0, 1, 55, 56, 63, 64, 65]) {
      const sha = new Sha256().add(bytes.subarray(0, first)).add(bytes.subarray(first, first + second)).add(bytes.subarray(first + second));
      assert.equal(sha.end(), whole, `cut after ${first} and ${second} more`);
    }
  }
});

test('past 512 MB the length needs its second number', () => {
  const part = made(64 * 1024 * 1024);
  const [ours, theirs] = [new Sha256(), createHash('sha256')];
  for (let times = 0; times < 9; times += 1) {
    ours.add(part);
    theirs.update(part);
  }
  assert.equal(ours.end(), theirs.digest('hex'));
});

test('a file is read a piece at a time, on and beside each edge', async () => {
  const piece = 128;
  for (const length of [0, 1, 55, 56, 63, 64, 65, 127, 128, 129, 183, 184, 255, 256, 257, 1000]) {
    const bytes = made(length);
    const told = [];
    const answer = await fingerprintOfFile(new Blob([bytes]), { piece, onProgress: (done) => told.push(done) });
    assert.deepEqual(answer, { ok: true, fingerprint: nodes(bytes) }, `${length} bytes`);
    assert.equal(told.length, Math.ceil(length / piece));
    assert.deepEqual(told, [...told].sort((one, other) => one - other));
    if (length > 0) assert.equal(told.at(-1), 1);
  }
  const large = made(5 * 1024 * 1024 + 3);
  assert.deepEqual(await fingerprintOfFile(new Blob([large])), { ok: true, fingerprint: nodes(large) });
});

test('a file that is too large, cannot be read or is stopped has no fingerprint', async () => {
  const pretend = (size, read) => ({ size, slice: () => ({ arrayBuffer: read }) });
  let read = 0;
  const counted = async () => {
    read += 1;
    return new ArrayBuffer(2 * 1024 * 1024);
  };
  assert.deepEqual(await fingerprintOfFile(pretend(LARGEST_FILE + 1, counted)), { ok: false, reason: 'too-large' });
  assert.equal(read, 0);

  const refuses = async () => {
    throw new DOMException('gone', 'NotReadableError');
  };
  assert.deepEqual(await fingerprintOfFile(pretend(10, refuses)), { ok: false, reason: 'unreadable' });
  // A file that got shorter while it was read.
  assert.deepEqual(await fingerprintOfFile(pretend(10, async () => new ArrayBuffer(4))), { ok: false, reason: 'unreadable' });

  const stop = new AbortController();
  const answer = await fingerprintOfFile(pretend(LARGEST_FILE, counted), { signal: stop.signal, onProgress: () => stop.abort() });
  assert.deepEqual([answer, read], [{ ok: false, reason: 'stopped' }, 2]);
});

test('a fingerprint is shown in 16 groups of four', () => {
  const groups = inFours(fingerprintOfText('abc'));
  assert.deepEqual([groups.length, groups[0], groups[15]], [16, 'ba78', '15ad']);
});
