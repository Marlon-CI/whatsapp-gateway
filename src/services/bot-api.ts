import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { signWebhook } from '../lib/crypto.js';

/** True for addresses inside a private network, the server itself or cloud metadata services. */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number) as [number, number];
    return (
      a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224
    );
  }
  const v = ip.toLowerCase();
  if (v === '::' || v === '::1') return true;
  if (v.startsWith('::ffff:')) return isPrivateAddress(v.slice(7));
  return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(v);
}

/**
 * The "Connect to your system" step: posts the bot's answers to the company's own https address
 * and returns its JSON reply. Refuses private addresses, follows no redirects, waits 8 seconds at
 * most and reads 64 KB at most. Signed like webhooks when the company has a webhook secret.
 */
export function apiCaller(opts: { secret?: string | null; conversationId: string; waId: string; fetchImpl?: typeof fetch; resolve?: (host: string) => Promise<string[]> }) {
  const resolve = opts.resolve ?? (async (host: string) => (await lookup(host, { all: true })).map((r) => r.address));
  return async (url: string, vars: Record<string, unknown>): Promise<unknown> => {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password) throw new Error('Only plain https addresses');
    const addresses = isIP(u.hostname.replace(/^\[|\]$/g, '')) ? [u.hostname.replace(/^\[|\]$/g, '')] : await resolve(u.hostname);
    if (!addresses.length || addresses.some(isPrivateAddress)) throw new Error('Address not allowed');
    const body = JSON.stringify({ conversation_id: opts.conversationId, customer: opts.waId, answers: vars });
    const ts = Math.floor(Date.now() / 1000);
    const res = await (opts.fetchImpl ?? fetch)(u, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'ChatShout-Bot/1',
        ...(opts.secret ? { 'X-Gateway-Signature': signWebhook(opts.secret, ts, body) } : {}),
      },
      body,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > 65_536) throw new Error('Reply too large');
    return text ? JSON.parse(text) : {};
  };
}
