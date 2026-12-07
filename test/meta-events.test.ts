import { describe, expect, it } from 'vitest';
import { parseMetaWebhook } from '../src/services/meta-events.js';

describe('parseMetaWebhook', () => {
  it('extracts inbound messages, statuses with pricing, and account updates', () => {
    const events = parseMetaWebhook({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: '111',
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: 'PN1' },
                contacts: [{ wa_id: '5978000001', profile: { name: 'Anita' } }],
                messages: [{ id: 'wamid.in1', from: '5978000001', timestamp: '1', type: 'text', text: { body: 'Hoi' } }],
                statuses: [
                  { id: 'wamid.out1', status: 'delivered', recipient_id: '5978000002', timestamp: '2', pricing: { billable: true, category: 'marketing', pricing_model: 'PMP' } },
                ],
              },
            },
            { field: 'message_template_status_update', value: { event: 'APPROVED', message_template_name: 'welcome' } },
          ],
        },
      ],
    });
    expect(events).toHaveLength(3);
    expect(events[0]).toMatchObject({ type: 'message.received', phoneNumberId: 'PN1', from: '5978000001', contactName: 'Anita', messageType: 'text' });
    expect(events[1]).toMatchObject({ type: 'message.status', waMessageId: 'wamid.out1', status: 'delivered', pricing: { category: 'marketing' } });
    expect(events[2]).toMatchObject({ type: 'account.update', field: 'message_template_status_update', wabaId: '111' });
  });

  it('ignores other objects', () => {
    expect(parseMetaWebhook({ object: 'page', entry: [] })).toEqual([]);
  });
});
