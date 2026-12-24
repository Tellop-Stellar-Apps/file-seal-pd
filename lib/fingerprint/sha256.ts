/**
 * SHA-256, worked out in the page itself: the fingerprint of a text or a file.
 *
 * The same bytes always give the same 64 characters, and one changed letter
 * gives quite different ones. A fingerprint does not give the file back: all
 * that somebody can do is guess a file and compare. This is the standard's own
 * recipe (FIPS 180-4) with nothing imported, because a browser offers its
 * built-in one only to pages it calls secure.
 *
 *  - {@link fingerprintOfText}: a short text, at once.
 *  - {@link fingerprintOfFile}: a file, read a piece at a time, so that a large
 *    one never fills the computer's memory and the page stays alive.
 *  - {@link Sha256}: the recipe itself, for bytes that arrive in parts.
 */

/** The largest file {@link fingerprintOfFile} reads: 500 MB. */
export const LARGEST_FILE = 500_000_000;
/** How much of a file is read at a time. */
const PIECE = 2 * 1024 * 1024;

/** The recipe's 64 fixed numbers, one for each round. */
const ROUNDS = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** The recipe takes 64 bytes at a time. */
const BLOCK = 64;

const turned = (word: number, by: number) => (word >>> by) | (word << (32 - by));

export class Sha256 {
  /** The eight numbers that become the fingerprint. */
  private readonly state = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  private readonly words = new Uint32Array(64);
  /** Bytes that do not fill a block yet. */
  private readonly rest = new Uint8Array(BLOCK);
  private restLength = 0;
  private length = 0;

  /** Takes the next bytes, however many. */
  add(bytes: Uint8Array): this {
    this.length += bytes.length;
    let from = 0;
    if (this.restLength > 0) {
      from = Math.min(BLOCK - this.restLength, bytes.length);
      this.rest.set(bytes.subarray(0, from), this.restLength);
      this.restLength += from;
      if (this.restLength < BLOCK) return this;
      this.block(this.rest, 0);
    }
    for (; from + BLOCK <= bytes.length; from += BLOCK) this.block(bytes, from);
    this.rest.set(bytes.subarray(from));
    this.restLength = bytes.length - from;
    return this;
  }

  /** The fingerprint of everything added: 64 characters of 0 to 9 and a to f. Add nothing after it. */
  end(): string {
    // The recipe closes with one set bit, zeros, and the length in bits as two 32-bit numbers.
    const { length } = this;
    const closing = new Uint8Array((this.restLength < BLOCK - 8 ? BLOCK : 2 * BLOCK) - this.restLength);
    closing[0] = 0x80;
    const view = new DataView(closing.buffer);
    view.setUint32(closing.length - 8, Math.floor(length / 0x20000000));
    view.setUint32(closing.length - 4, (length << 3) >>> 0);
    this.add(closing);
    return Array.from(this.state, (word) => word.toString(16).padStart(8, '0')).join('');
  }

  private block(bytes: Uint8Array, from: number): void {
    const { words, state } = this;
    for (let at = 0; at < 16; at += 1) {
      const byte = from + 4 * at;
      words[at] = (bytes[byte] << 24) | (bytes[byte + 1] << 16) | (bytes[byte + 2] << 8) | bytes[byte + 3];
    }
    for (let at = 16; at < 64; at += 1) {
      const early = words[at - 15];
      const late = words[at - 2];
      const mixEarly = turned(early, 7) ^ turned(early, 18) ^ (early >>> 3);
      const mixLate = turned(late, 17) ^ turned(late, 19) ^ (late >>> 10);
      words[at] = words[at - 16] + mixEarly + words[at - 7] + mixLate;
    }
    let [a, b, c, d, e, f, g, h] = state;
    for (let at = 0; at < 64; at += 1) {
      const mixE = turned(e, 6) ^ turned(e, 11) ^ turned(e, 25);
      const choice = (e & f) ^ (~e & g);
      const first = (h + mixE + choice + ROUNDS[at] + words[at]) | 0;
      const mixA = turned(a, 2) ^ turned(a, 13) ^ turned(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      h = g;
      g = f;
      f = e;
      e = (d + first) | 0;
      d = c;
      c = b;
      b = a;
      a = (first + mixA + majority) | 0;
    }
    state[0] += a;
    state[1] += b;
    state[2] += c;
    state[3] += d;
    state[4] += e;
    state[5] += f;
    state[6] += g;
    state[7] += h;
  }
}

/** The fingerprint of a text, as UTF-8 bytes. */
export function fingerprintOfText(text: string): string {
  return new Sha256().add(new TextEncoder().encode(text)).end();
}

export type FileFingerprint =
  | { readonly ok: true; readonly fingerprint: string }
  /**
   * `too-large`: more than {@link LARGEST_FILE}. `unreadable`: the browser could
   * not read it all, as with a folder, a file that went or got shorter, or one
   * that the browser itself saw change meanwhile (Chrome does, by its saved time).
   * `stopped`: `signal` said to stop.
   */
  | { readonly ok: false; readonly reason: 'too-large' | 'unreadable' | 'stopped' };

/**
 * The fingerprint of a file, which is only read, on this computer.
 * `onProgress` is told how much is done, from 0 to 1, after each piece.
 */
export async function fingerprintOfFile(
  file: Blob,
  { onProgress, signal, piece = PIECE }: { readonly onProgress?: (done: number) => void; readonly signal?: AbortSignal; readonly piece?: number } = {},
): Promise<FileFingerprint> {
  if (file.size > LARGEST_FILE) return { ok: false, reason: 'too-large' };
  const sha = new Sha256();
  for (let from = 0; from < file.size; from += piece) {
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await file.slice(from, from + piece).arrayBuffer());
    } catch {
      return { ok: false, reason: 'unreadable' };
    }
    if (signal?.aborted === true) return { ok: false, reason: 'stopped' };
    if (bytes.length !== Math.min(piece, file.size - from)) return { ok: false, reason: 'unreadable' };
    sha.add(bytes);
    onProgress?.((from + bytes.length) / file.size);
  }
  return { ok: true, fingerprint: sha.end() };
}

/** A fingerprint in 16 groups of four characters, as a page shows it. */
export function inFours(fingerprint: string): readonly string[] {
  return fingerprint.match(/.{1,4}/gu) ?? [];
}
