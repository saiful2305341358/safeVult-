import { describe, expect, it } from 'vitest';
import { DEFAULT_API_BASE_URL, resolveApiBaseUrl } from '../scripts/api-base-url.js';

describe('resolveApiBaseUrl (TRD §4.2)', () => {
  it('defaults to the local dev API when unset or blank', () => {
    expect(resolveApiBaseUrl(undefined)).toBe(DEFAULT_API_BASE_URL);
    expect(resolveApiBaseUrl('   ')).toBe(DEFAULT_API_BASE_URL);
  });

  it.each([
    ['https://api.securevault.example/api/v1', 'https://api.securevault.example/api/v1'],
    ['https://api.securevault.example/api/v1/', 'https://api.securevault.example/api/v1'],
    ['http://localhost:8080/api/v1', 'http://localhost:8080/api/v1'],
    ['http://127.0.0.1:8080/api/v1', 'http://127.0.0.1:8080/api/v1'],
    ['https://localhost:8443/api/v1', 'https://localhost:8443/api/v1'],
  ])('accepts %s', (input, expected) => {
    expect(resolveApiBaseUrl(input)).toBe(expected);
  });

  it.each([
    ['http://api.securevault.example/api/v1', /must use https/],
    ['http://192.168.1.10:8080/api/v1', /must use https/],
    ['http://localhost.evil.example/api/v1', /must use https/],
    ['ftp://localhost/api/v1', /must use https/],
    ['not a url', /not a valid URL/],
    ['https://user:pw@api.example/api/v1', /credentials/],
    ['https://api.example/api/v1?debug=1', /query string or fragment/],
  ])('rejects %s', (input, message) => {
    expect(() => resolveApiBaseUrl(input)).toThrow(message);
  });
});
