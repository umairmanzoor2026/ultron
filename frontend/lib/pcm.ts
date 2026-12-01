// Decode little-endian 16-bit PCM bytes into Float32 samples, carrying an odd
// trailing byte over to the next network chunk.

export interface PcmDecodeResult {
  samples: Float32Array;
  leftover: number | null;
}

export function decodePcm16(bytes: Uint8Array, leftover: number | null): PcmDecodeResult {
  const total = bytes.length;
  const count = Math.floor(((leftover !== null ? 1 : 0) + total) / 2);
  const samples = new Float32Array(count);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 0;
  let i = 0;
  let carry = leftover;
  if (carry !== null && total > 0) {
    const joined = ((bytes[0] << 8) | carry) << 16 >> 16; // low byte was carried
    samples[o++] = joined / 32768;
    i = 1;
    carry = null;
  }
  for (; i + 1 < total; i += 2) samples[o++] = view.getInt16(i, true) / 32768;
  if (i < total) carry = bytes[i];
  return { samples: o === count ? samples : samples.subarray(0, o), leftover: carry };
}
