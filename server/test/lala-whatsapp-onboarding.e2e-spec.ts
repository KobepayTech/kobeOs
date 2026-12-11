import { INestApplication } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { LalaWhatsAppConnection } from '../src/lala/lala-whatsapp-connection.entity';
import { bootTestApp, resetDb } from './setup';

describe('Hotel WhatsApp self-service', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await bootTestApp(); });
  beforeEach(async () => { await resetDb(app); });
  afterAll(async () => { await app?.close(); });
  it('validates ownership, provisions the sender, scopes callbacks and supports pausing', async () => {
    const env = {
      LALA_CLOUD_BOOKING_ENABLED: 'true', LALA_WA_SELF_SERVE_ENABLED: 'true',
      LALA_WA_SIGNUP_APP_ID: '109876', LALA_WA_SIGNUP_CONFIG_ID: '199888',
      LALA_WA_APP_SECRET: 'simulated-meta-secret', LALA_WA_VERIFY_TOKEN: 'simulated-meta-verify-token',
      LALA_WA_QUOTE_SECRET: 'a-staging-only-quote-secret-over-32', LALA_WA_GRAPH_VERSION: 'v27.0',
      PROVIDER_ENCRYPTION_KEY: 'a-staging-only-encryption-key-over-32',
    };
    const before = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
    Object.assign(process.env, env);
    const calls: string[] = [];
    const outbound: string[] = [];
    let allowedPhone = '22222';
    const mock = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      expect(url).toMatch(/^https:\/\/graph.facebook.com\/v27\.0\//);
      calls.push(url);
      if (url.includes('/oauth/access_token?')) return Response.json({ access_token: 'tenant-token-not-public' });
      if (url.includes('/phone_numbers?')) return Response.json({ data: [{ id: allowedPhone, display_phone_number: '+255 700 111 222', status: 'PENDING' }] });
      if (url.endsWith('/messages')) {
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer tenant-token-not-public');
        outbound.push(String(init?.body));
      }
      return Response.json({ success: true });
    });
    const http = () => app.getHttpServer();
    const register = async (email: string) => {
      const r = await request(http()).post('/api/auth/register').send({ email, password: 'secret123' }).expect(201);
      return { Authorization: `Bearer ${r.body.accessToken}` };
    };
    const makeHotel = async (user: { Authorization: string }, slug: string) => {
      const r = await request(http()).post('/api/hotel/properties').set(user).send({ name: slug, slug, currency: 'TZS' }).expect(201);
      return r.body.id as string;
    };
    const route = (id: string) => `/api/lala/hotels/${id}/whatsapp`;
    const webhook = '/api/lala-whatsapp/webhook/embedded';
    const sendSearch = (waba: string, sig?: string) => {
      const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: waba, changes: [{
        field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: '22222' },
          messages: [{ type: 'text', from: '255733333333', text: { body: 'BOOK hotel | 2032-08-01 | 2032-08-02 | 1' } }],
        },
      }] }] });
      return request(http()).post(webhook).type('application/json').set('x-hub-signature-256',
        sig ?? `sha256=${createHmac('sha256', env.LALA_WA_APP_SECRET).update(raw).digest('hex')}`).send(raw);
    };

    try {
      const owner = await register('hotel-owner-selfserve@example.test');
      const other = await register('hotel-other-selfserve@example.test');
      const hotel = await makeHotel(owner, 'hotel-first');
      const another = await makeHotel(other, 'hotel-other');
      let roomId = '';
      for (const [id, user, type] of [[hotel, owner, 'Double'], [another, other, 'Private Suite']] as const) {
        const r = await request(http()).post('/api/hotel/rooms').set(user)
          .send({ hotelId: id, roomNumber: '101', type, rate: 50000, capacity: 2 }).expect(201);
        if (id === hotel) roomId = r.body.id as string;
        await request(http()).patch(`/api/lala/hotels/${id}/profile`).set(user)
          .send({ policies: { allowCloudRequests: true } }).expect(200);
      }
      await request(http()).get(route(hotel)).set(other).expect(404);
      await request(http()).post(`${route(hotel)}/session`).expect(401);
      const s = await request(http()).post(`${route(hotel)}/session`).set(owner).expect(201);
      const code = { code: 'mock-one-time-approval', wabaId: '11111', phoneId: '22222', session: s.body.session };
      await request(http()).post(`${route(another)}/connect`).set(other).send(code).expect(400);
      expect(calls).toHaveLength(0);
      allowedPhone = '23333';
      await request(http()).post(`${route(hotel)}/connect`).set(owner).send(code).expect(400);
      expect(calls.some(url => url.endsWith('/register'))).toBe(false);
      allowedPhone = '22222';

      const result = await request(http()).post(`${route(hotel)}/connect`).set(owner).send(code).expect(201);
      expect(result.body).toEqual({ active: true, displayPhone: '+255 700 111 222' });
      expect(calls.filter(url => url.endsWith('/register'))).toHaveLength(1);
      expect(calls.filter(url => url.endsWith('/subscribed_apps'))).toHaveLength(1);
      const [saved] = await app.get(DataSource).getRepository(LalaWhatsAppConnection)
        .createQueryBuilder('row').addSelect('row.credential').getMany();
      expect(saved.credential).not.toContain('tenant-token-not-public');
      const s2 = await request(http()).post(`${route(another)}/session`).set(other).expect(201);
      await request(http()).post(`${route(another)}/connect`).set(other).send({ ...code, session: s2.body.session }).expect(409);

      await request(http()).get(webhook).query({ 'hub.mode': 'subscribe', 'hub.verify_token': env.LALA_WA_VERIFY_TOKEN, 'hub.challenge': '123456' }).expect(200, '123456');
      await sendSearch('11111', 'bad-signature').expect(403);
      await sendSearch('99999').expect(200);
      expect(outbound).toHaveLength(0);
      await sendSearch('11111').expect(200);
      expect(outbound).toHaveLength(1);
      expect(outbound[0]).toContain(roomId);
      expect(outbound[0]).not.toContain('Private Suite');
      await request(http()).patch(route(hotel)).set(other).send({ active: false }).expect(404);
      await request(http()).patch(route(hotel)).set(owner).send({ active: false }).expect(200);
      await sendSearch('11111').expect(200);
      expect(outbound).toHaveLength(1);
    } finally {
      mock.mockRestore();
      for (const [key, value] of Object.entries(before)) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    }
  });
});
