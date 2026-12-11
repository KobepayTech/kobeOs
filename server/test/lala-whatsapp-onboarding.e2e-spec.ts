import { INestApplication } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { LalaWhatsAppOnboarding } from '../src/lala/lala-whatsapp-onboarding';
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
    let phoneStatus = 'PENDING';
    let refreshFails = true;
    let currentToken = 'tenant-token-not-public';
    const day = 24 * 60 * 60_000;
    const defaultExpiry = Math.floor((Date.now() + 60 * day) / 1000);
    const renewedExpiry = defaultExpiry + 1000;
    let permitted = true;
    const mock = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      expect(url).toMatch(/^https:\/\/graph.facebook.com\/v27\.0\//);
      calls.push(url);
      if (url.includes('grant_type=fb_exchange_token')) {
        if (refreshFails) return new Response(null, { status: 400 });
        currentToken = 'rotated-token-not-public';
        return Response.json({ access_token: currentToken });
      }
      if (url.includes('/oauth/access_token?')) return Response.json({ access_token: currentToken });
      if (url.includes('/debug_token?')) return Response.json({ data: {
        app_id: env.LALA_WA_SIGNUP_APP_ID, is_valid: true, data_access_expires_at: 0,
        expires_at: url.includes('rotated-token') ? renewedExpiry : defaultExpiry,
        scopes: permitted ? ['whatsapp_business_management', 'whatsapp_business_messaging'] : ['whatsapp_business_messaging'],
      } });
      if (url.includes('/phone_numbers?')) return Response.json({ data: [{ id: allowedPhone, display_phone_number: '+255 700 111 222', status: phoneStatus }] });
      if (url.endsWith('/messages')) {
        expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${currentToken}`);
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

      permitted = false;
      await request(http()).post(`${route(hotel)}/connect`).set(owner).send(code).expect(400);
      expect(calls.some(url => url.endsWith('/register'))).toBe(false);
      permitted = true;
      const result = await request(http()).post(`${route(hotel)}/connect`).set(owner).send(code).expect(201);
      expect(result.body).toEqual({
        active: true, displayPhone: '+255 700 111 222', credentialStatus: 'valid',
        expiresAt: new Date(defaultExpiry * 1000).toISOString(),
      });
      expect(s.body.expiresAt).toBeGreaterThan(Date.now());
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
      const repo = app.get(DataSource).getRepository(LalaWhatsAppConnection);
      const expiring = new Date(Date.now() + 2 * day);
      await repo.update(saved.id, { credentialExpiresAt: expiring });
      expect((await request(http()).get(route(hotel)).set(owner).expect(200)).body.connection.credentialStatus).toBe('expiring');
      await app.get(LalaWhatsAppOnboarding).renewCreds();
      expect((await repo.findOneByOrFail({ id: saved.id })).credentialExpiresAt).toEqual(expiring);
      refreshFails = false;
      await app.get(LalaWhatsAppOnboarding).renewCreds();
      expect(calls.filter(url => url.includes('grant_type=fb_exchange_token'))).toHaveLength(1);
      await repo.update(saved.id, { credentialRefreshAttemptAt: new Date(Date.now() - 2 * day) });
      await app.get(LalaWhatsAppOnboarding).renewCreds();
      expect((await repo.findOneByOrFail({ id: saved.id })).credentialExpiresAt).toEqual(new Date(renewedExpiry * 1000));
      await sendSearch('11111').expect(200);
      expect(outbound).toHaveLength(2);
      await repo.update(saved.id, { credentialExpiresAt: new Date(Date.now() - 10_000) });
      await sendSearch('11111').expect(200);
      expect(outbound).toHaveLength(2);
      expect((await request(http()).get(route(hotel)).set(owner).expect(200)).body.connection.credentialStatus).toBe('reconnect');

      await request(http()).patch(route(hotel)).set(other).send({ active: false }).expect(404);
      await request(http()).patch(route(hotel)).set(owner).send({ active: false }).expect(200);
      await request(http()).patch(route(hotel)).set(owner).send({ active: true }).expect(400);
      phoneStatus = 'CONNECTED';
      const refreshed = await request(http()).post(`${route(hotel)}/session`).set(owner).expect(201);
      const restored = await request(http()).post(`${route(hotel)}/connect`).set(owner)
        .send({ ...code, code: 'mock-second-one-time-approval', session: refreshed.body.session }).expect(201);
      expect(restored.body).toMatchObject({ active: false, credentialStatus: 'valid' });
      expect(calls.filter(url => url.endsWith('/register'))).toHaveLength(1);
      await sendSearch('11111').expect(200);
      expect(outbound).toHaveLength(2);
      await request(http()).patch(route(hotel)).set(owner).send({ active: true }).expect(200);
      await sendSearch('11111').expect(200);
      expect(outbound).toHaveLength(3);
    } finally {
      mock.mockRestore();
      for (const [key, value] of Object.entries(before)) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    }
  });
});
