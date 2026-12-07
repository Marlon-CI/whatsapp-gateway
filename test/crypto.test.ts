import { createHmac, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decrypt, encrypt, generateApiKey, sha256, signWebhook, verifyMetaSignature } from '../src/lib/crypto.js';
import { createOnboardingToken, verifyOnboardingToken } from '../src/services/onboarding.js';

const key = randomBytes(32).toString('base64');

describe('crypto', () => {
  it('round-trips encrypted tokens and rejects tampering', () => {
    const enc = encrypt('EAAG-secret-token', key);
    expect(decrypt(enc, key)).toBe('EAAG-secret-token');
    const buf = Buffer.from(enc, 'base64');
    buf[buf.length - 1]! ^= 1;
    expect(() => decrypt(buf.toString('base64'), key)).toThrow();
  });

  it('stores only a hash of API keys', () => {
    const k = generateApiKey();
    expect(k.key.startsWith('wgk_')).toBe(true);
    expect(k.hash).toBe(sha256(k.key));
    expect(k.prefix).toBe(k.key.slice(0, 10));
  });

  it('verifies Meta signatures on the raw body', () => {
    const body = Buffer.from('{"object":"whatsapp_business_account"}');
    const sig = 'sha256=' + createHmac('sha256', 'app-secret').update(body).digest('hex');
    expect(verifyMetaSignature('app-secret', body, sig)).toBe(true);
    expect(verifyMetaSignature('other-secret', body, sig)).toBe(false);
    expect(verifyMetaSignature('app-secret', body, undefined)).toBe(false);
    expect(verifyMetaSignature('', body, sig)).toBe(false);
  });

  it('signs forwarded webhooks with timestamp and body', () => {
    const header = signWebhook('whsec_x', 1700000000, '{"a":1}');
    const mac = createHmac('sha256', 'whsec_x').update('1700000000.{"a":1}').digest('hex');
    expect(header).toBe(`t=1700000000,v1=${mac}`);
  });

  it('accepts valid onboarding tokens and rejects expired or forged ones', () => {
    const now = Date.now();
    const t = createOnboardingToken(key, 'tenant-1', 60, now);
    expect(verifyOnboardingToken(key, t, now)).toBe('tenant-1');
    expect(verifyOnboardingToken(key, t, now + 61_000)).toBeNull();
    expect(verifyOnboardingToken(randomBytes(32).toString('base64'), t, now)).toBeNull();
    expect(verifyOnboardingToken(key, t.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')), now)).toBeNull();
  });
});
