import { describe, expect, it } from 'vitest';
import { embeddedWhatsAppAssets } from './LalaWhatsAppSetup';

describe('Lala WhatsApp Embedded Signup callback', () => {
  const payload = { type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH',
    data: { waba_id: '123456', phone_number_id: '654321' } };
  function receive(origin: string, data: unknown) {
    return embeddedWhatsAppAssets(new MessageEvent('message', { origin, data }));
  }
  it('parses the two asset identifiers returned by Meta', () => {
    expect(receive('https://www.facebook.com', JSON.stringify(payload))).toEqual({ wabaId: '123456', phoneId: '654321' });
  });
  it('ignores other origins, cancellations and malformed asset identifiers', () => {
    expect(receive('https://notfacebook.com', payload)).toBeNull();
    expect(receive('https://facebook.com.example.test', payload)).toBeNull();
    expect(receive('https://www.facebook.com', { ...payload, event: 'CANCEL' })).toBeNull();
    expect(receive('https://www.facebook.com', { ...payload, data: { waba_id: 'abc' } })).toBeNull();
  });
});
