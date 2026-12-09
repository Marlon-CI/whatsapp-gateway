import { describe, expect, it } from 'vitest';
import { failureReason, messageText } from '../src/lib/failure-reasons.js';

describe('failure reasons', () => {
  it('reads Meta webhook errors, send errors and YCloud errors', () => {
    expect(failureReason([{ code: 131026, title: 'Message undeliverable' }])).toMatchObject({ code: 131026, sms: true });
    expect(failureReason({ message: 'x', status: 400, meta: { error: { code: 131047, message: 'Re-engagement message' } } })?.reason).toMatch(/24-hour/);
    expect(failureReason([{ code: '131050', title: 'User stopped marketing' }])).toMatchObject({ code: 131050, sms: false });
    expect(failureReason([{ code: null, title: 'Odd new error' }])).toEqual({ code: null, reason: 'Odd new error', sms: true });
    expect(failureReason(null)).toBeNull();
  });
  it('turns a message into text for SMS', () => {
    expect(messageText('text', { text: { body: 'Hi' } })).toBe('Hi');
    expect(messageText('template', { template: { name: 'premie', components: [{ type: 'body', parameters: [{ type: 'text', text: 'Jan' }, { type: 'text', text: 'P-1' }] }] } })).toBe('Template premie (Jan | P-1)');
  });
});
