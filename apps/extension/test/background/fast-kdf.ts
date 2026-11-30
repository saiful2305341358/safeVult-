/** Fast stand-in KDF for background tests (real KDFs are tested in @securevault/crypto and 3.5). */
export async function fastDeriveKek(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const data = new Uint8Array([...new TextEncoder().encode(password), ...salt]);
  const raw = await crypto.subtle.digest('SHA-256', data);
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
