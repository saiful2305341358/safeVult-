/**
 * Encodings searched by the plaintext canary scan (plan 4.7, Schema §7). Every way `value` could show up inside larger text: UTF-8, hex (both cases), and Base64 at
 * each of the 3 byte alignments (inner characters that don't depend on neighbouring bytes).
 */
export function encodings(value: string): string[] {
  const bytes = Buffer.from(value, 'utf8');
  const out = [value, bytes.toString('hex'), bytes.toString('hex').toUpperCase()];
  for (let offset = 0; offset < 3; offset++) {
    const b64 = Buffer.concat([Buffer.alloc(offset), bytes]).toString('base64');
    // Drop chars mixing in the padding bytes before, and the last (possibly partial) group.
    const start = Math.ceil((offset * 4) / 3);
    const end = Math.floor(((offset + bytes.length) * 4) / 3) - 1;
    out.push(b64.slice(start, end));
  }
  return out.filter((s) => s.length >= 8);
}
