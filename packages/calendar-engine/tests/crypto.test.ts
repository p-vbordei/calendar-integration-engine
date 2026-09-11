import { describe, expect, test } from 'bun:test';
import { decryptToken, encryptToken } from '../src/crypto/token-crypto';

describe('AES-256-GCM Token Encryption', () => {
  const secret = 'super-secret-production-encryption-key-32b!';

  test('should encrypt and decrypt access token correctly', async () => {
    const rawToken = 'ya29.a0AfH6SMD_mock_google_oauth_token_xyz_12345';
    const encrypted = await encryptToken(rawToken, secret);

    expect(encrypted).toBeString();
    expect(encrypted).not.toEqual(rawToken);

    const decrypted = await decryptToken(encrypted, secret);
    expect(decrypted).toEqual(rawToken);
  });

  test('should produce different ciphertexts for the same plaintext due to random IV', async () => {
    const token = 'refresh_token_abc_987';
    const enc1 = await encryptToken(token, secret);
    const enc2 = await encryptToken(token, secret);

    expect(enc1).not.toEqual(enc2);

    expect(await decryptToken(enc1, secret)).toEqual(token);
    expect(await decryptToken(enc2, secret)).toEqual(token);
  });

  test('should fail decryption when using wrong secret', async () => {
    const token = 'secret_payload';
    const encrypted = await encryptToken(token, secret);

    expect(async () => {
      await decryptToken(encrypted, 'wrong-secret-key-different-hash');
    }).toThrow();
  });

  test('should encode and decode OAuth state with Unicode and URL-safe base64', () => {
    const { encodeOAuthState, decodeOAuthState } = require('../src/crypto/token-crypto');
    const original = {
      userId: 'usr_ștefan_münchen_123',
      provider: 'google',
      redirectUri: 'https://example.com/api/calendar/callback?city=București&lang=ro',
      nonce: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
    };

    const encoded = encodeOAuthState(original);
    // Must be URL safe (no '+', '/', or '=')
    expect(encoded).not.toContain('+');
    expect(encoded).not.toContain('/');
    expect(encoded).not.toContain('=');

    const decoded = decodeOAuthState(encoded);
    expect(decoded).toEqual(original);
  });
});
