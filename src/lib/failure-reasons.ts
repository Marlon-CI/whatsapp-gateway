/**
 * Plain-language reasons for failed WhatsApp messages, from the error codes Meta (or YCloud, which passes Meta's codes on)
 * sends back. `sms` says whether sending the same message by SMS (SMSShout) makes sense.
 * Codes: https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes
 */
export interface FailureReason {
  code: number | null;
  reason: string;
  sms: boolean;
}

const REASONS: Record<number, { reason: string; sms: boolean }> = {
  131026: { reason: 'Number is not on WhatsApp, or cannot receive this message', sms: true },
  133010: { reason: 'Number is not on WhatsApp', sms: true },
  131047: { reason: 'The 24-hour window is closed: send an approved template instead', sms: true },
  131049: { reason: 'Meta limited marketing messages to this person for now', sms: true },
  131050: { reason: 'The customer stopped marketing messages from you', sms: false },
  131021: { reason: 'Sender and receiver are the same number', sms: false },
  131048: { reason: 'Too many messages flagged as spam: sending is limited', sms: true },
  131056: { reason: 'Too many messages to this number in a short time', sms: true },
  130429: { reason: 'Sending too fast (rate limit): try again later', sms: true },
  131042: { reason: 'Payment problem on the WhatsApp account', sms: true },
  131031: { reason: 'The WhatsApp account is locked', sms: true },
  131051: { reason: 'This message type is not supported', sms: true },
  131052: { reason: 'Media could not be downloaded', sms: true },
  131053: { reason: 'Media could not be uploaded', sms: true },
  132000: { reason: 'Template variables do not match the template', sms: true },
  132001: { reason: 'Template does not exist in this language', sms: true },
  132005: { reason: 'Template text is too long after filling in the variables', sms: true },
  132007: { reason: 'Template content breaks WhatsApp policy', sms: true },
  132015: { reason: 'Template is paused by Meta (low quality)', sms: true },
  132016: { reason: 'Template is disabled by Meta', sms: true },
  130472: { reason: 'Not delivered: part of a Meta experiment on marketing messages', sms: true },
  131000: { reason: 'Something went wrong at WhatsApp', sms: true },
  131016: { reason: 'WhatsApp is temporarily unavailable', sms: true },
};

/** Finds Meta's error code and text in any of the shapes we store (webhook array, send error, YCloud). */
export function failureReason(error: unknown): FailureReason | null {
  if (!error) return null;
  const e: any = Array.isArray(error) ? error[0] : error;
  if (!e) return null;
  const inner = e.meta?.error ?? e.details?.error ?? e.details ?? {};
  const raw = e.code ?? inner.code ?? null;
  const code = raw === null || raw === undefined || Number.isNaN(Number(raw)) ? null : Number(raw);
  const known = code !== null ? REASONS[code] : undefined;
  if (known) return { code, ...known };
  const text = e.title ?? e.message ?? inner.message ?? inner.error_user_msg ?? 'Unknown reason';
  return { code, reason: String(text), sms: true };
}

/** Readable text of what was sent, for re-sending it by SMS. */
export function messageText(type: string, payload: any): string {
  const p = payload ?? {};
  if (p.text?.body) return p.text.body;
  if (type === 'template' || p.template) {
    const params = (p.template?.components ?? []).flatMap((c: any) => (c.parameters ?? []).map((x: any) => x.text ?? '')).filter(Boolean);
    return `Template ${p.template?.name ?? ''}${params.length ? ` (${params.join(' | ')})` : ''}`;
  }
  if (p.interactive?.body?.text) return p.interactive.body.text;
  if (p[type]?.caption) return p[type].caption;
  return type;
}
