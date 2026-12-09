import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';
import { connectWhatsApp, readOnboardingToken, verifyOnboardingToken } from '../services/onboarding.js';
import { connectSchema } from './admin.js';
import { GraphError } from '../lib/graph.js';
import { tenantProvider } from '../services/tenants.js';

/**
 * Hosted page where a client connects their WhatsApp number with Meta's Embedded Signup.
 * VERIFY against Meta's current Embedded Signup guide before going live (the flow version changes over time).
 */
export async function onboardingRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get<{ Querystring: { token?: string } }>('/onboarding', async (req, reply) => {
    const tenantId = req.query.token ? verifyOnboardingToken(ctx.config.ENCRYPTION_KEY, req.query.token) : null;
    if (!tenantId) return reply.code(403).type('text/html').send('<p>This onboarding link is invalid or has expired. Ask for a new one.</p>');
    if ((await tenantProvider(ctx.db, tenantId, ctx.config.MESSAGING_PROVIDER)) === 'ycloud') {
      // YCloud Partner Direct Link: a fresh two-hour signup link showing ChatShout's name and logo.
      if (!ctx.ycloud) return reply.code(503).type('text/html').send(simplePage(ctx.config.BRAND_NAME, 'Connecting is not available yet', 'Please contact your account manager.'));
      try {
        const link = await ctx.ycloud.createSignupLink(tenantId, ctx.config.YCLOUD_SIGNUP_LOCALE);
        return reply.redirect(link.onboardingUrl);
      } catch (err) {
        req.log.error({ err }, 'YCloud signup link failed');
        return reply.code(502).type('text/html').send(simplePage(ctx.config.BRAND_NAME, 'Something went wrong', 'We could not start the connection. Please try again in a few minutes.'));
      }
    }
    reply.header('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline' https://connect.facebook.net; frame-src https://www.facebook.com https://web.facebook.com; connect-src 'self' https://*.facebook.com");
    return reply.type('text/html').send(onboardingPage(ctx.config.META_APP_ID, ctx.config.META_ES_CONFIG_ID, ctx.config.META_GRAPH_VERSION, req.query.token!));
  });

  /** Where YCloud sends the company after signup. Set this as the redirect URL in Partner Direct Link. */
  app.get<{ Querystring: { status?: string } }>('/onboarding/done', async (req, reply) => {
    const ok = req.query.status === 'connected';
    return reply.type('text/html').send(
      simplePage(
        ctx.config.BRAND_NAME,
        ok ? 'Your WhatsApp number is connected' : 'Connection not finished',
        ok ? 'It appears in your dashboard within a minute. You can close this window.' : 'Open the link again from your dashboard to try again.',
      ),
    );
  });

  app.post<{ Querystring: { token?: string } }>('/onboarding/complete', async (req, reply) => {
    const tok = req.query.token ? readOnboardingToken(ctx.config.ENCRYPTION_KEY, req.query.token) : null;
    if (!tok) return reply.code(403).send({ error: 'invalid_token' });
    const parsed = connectSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    try {
      return await connectWhatsApp(ctx, tok.tenantId, { ...parsed.data, ...(tok.officeId ? { office_id: tok.officeId } : {}) }, 'onboarding_link');
    } catch (err) {
      req.log.error({ err }, 'Embedded Signup completion failed');
      const message = err instanceof GraphError ? err.message : 'Could not finish connecting. Please contact support.';
      return reply.code(502).send({ error: 'connect_failed', message });
    }
  });
}

function onboardingPage(appId: string, configId: string, version: string, token: string): string {
  const esc = (s: string) => s.replace(/[^A-Za-z0-9_.\-]/g, '');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect WhatsApp · ChatShout</title>
<link rel="icon" href="/app/favicon.ico" sizes="any"><link rel="icon" href="/app/brand/chatshout-icon.svg" type="image/svg+xml">
<style>body{font-family:system-ui,sans-serif;max-width:520px;margin:64px auto;padding:0 20px;color:#1a1a1a}
button{background:#1877f2;color:#fff;border:0;border-radius:6px;padding:12px 20px;font-size:16px;cursor:pointer}
label{display:block;margin:16px 0 4px}input{padding:8px;font-size:16px;width:10ch}#status{margin-top:20px}</style></head>
<body>
<img src="/app/brand/chatshout-logo.svg" alt="ChatShout" width="220" style="display:block;height:auto;margin-bottom:32px">
<h1>Connect your WhatsApp number</h1>
<p>Sign in with Facebook, choose or create your business, and add the phone number you want to use.</p>
<label for="pin">Choose a six-digit PIN for two-step verification</label>
<input id="pin" inputmode="numeric" maxlength="6" pattern="\\d{6}">
<p><button id="go">Connect with Facebook</button></p>
<p id="status" role="status"></p>
<script>
const TOKEN = ${JSON.stringify(token)};
let session = null, code = null;
const status = (t) => document.getElementById('status').textContent = t;
window.fbAsyncInit = () => FB.init({ appId: '${esc(appId)}', autoLogAppEvents: true, xfbml: false, version: '${esc(version)}' });
window.addEventListener('message', (e) => {
  if (!/facebook\\.com$/.test(new URL(e.origin).hostname)) return;
  try {
    const d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
    if (d.type !== 'WA_EMBEDDED_SIGNUP') return;
    if (d.event === 'CANCEL') status('Signup was cancelled.');
    else if (d.data && d.data.phone_number_id) { session = d.data; finish(); }
  } catch (_) {}
});
async function finish() {
  if (!session || !code) return;
  status('Finishing setup...');
  const pin = document.getElementById('pin').value;
  const res = await fetch('/onboarding/complete?token=' + encodeURIComponent(TOKEN), {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, waba_id: session.waba_id, phone_number_id: session.phone_number_id, ...(/^\\d{6}$/.test(pin) ? { pin } : {}) }),
  });
  const body = await res.json().catch(() => ({}));
  status(res.ok ? 'Done. Your number ' + (body.display_phone || '') + ' is connected.' : 'Something went wrong: ' + (body.message || res.status));
}
document.getElementById('go').onclick = () => {
  FB.login((r) => { if (r.authResponse && r.authResponse.code) { code = r.authResponse.code; finish(); } else status('Signup did not complete.'); },
    { config_id: '${esc(configId)}', response_type: 'code', override_default_response_type: true, extras: { setup: {}, sessionInfoVersion: '3' } });
};
</script>
<script async defer crossorigin="anonymous" src="https://connect.facebook.net/en_US/sdk.js"></script>
</body></html>`;
}

function simplePage(brand: string, title: string, text: string): string {
  const esc = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(brand)}</title><style>body{font-family:system-ui,sans-serif;max-width:520px;margin:64px auto;padding:0 20px;color:#14181F}
.bar{height:6px;background:linear-gradient(90deg,#FFD21F,#F6A12B,#33B8BC);border-radius:3px;margin-bottom:28px}</style></head>
<body><div class="bar"></div><p><strong>${esc(brand)}</strong></p><h1>${esc(title)}</h1><p>${esc(text)}</p></body></html>`;
}
