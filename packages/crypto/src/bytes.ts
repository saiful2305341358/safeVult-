/**
 * Internal byte helpers. Web Crypto's TS types want `ArrayBuffer`-backed views; every view this
 * package creates is one, so the narrowing below never copies in practice (a copy would leave an
 * extra, unzeroed buffer holding secret bytes — TRD §9.4).
 */
export function bufferSource(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  if (bytes.buffer instanceof ArrayBuffer) {
    return bytes as Uint8Array<ArrayBuffer>;
  }
  return new Uint8Array(bytes);
}

/** Best-effort zeroing of temporary secret buffers (TRD §9.4). */
export function wipe(...buffers: (Uint8Array | null | undefined)[]): void {
  for (const b of buffers) {
    b?.fill(0);
  }
}
