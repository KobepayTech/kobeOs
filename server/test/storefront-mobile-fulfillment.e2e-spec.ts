import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { PosOrder, PosProduct } from '../src/pos/pos.entity';
import { StoreSettings } from '../src/store-settings/store-settings.entity';
import { ErpTransaction } from '../src/erp/erp.entity';
import { WarehousePickTicket } from '../src/warehouse/pick-ticket.entity';
import { bootTestApp, resetDb } from './setup';

describe('Ordinary ERP storefront mobile checkout and staff fulfillment', () => {
  let app: INestApplication;
  let db: DataSource;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let merchant: { id: string; headers: { Authorization: string } };
  let staff: typeof merchant;
  let guest: typeof merchant;
  let product: PosProduct;
  const slug = 'johsport-test';
  const ref = 'SHOP-918CE65AA05C491D8A6680484C0161FD';
  const providerId = 'PALMPESA-QA-STOREFRONT';
  const place = (changes = {}) => request(http).post(`/api/store/${slug}/orders`).send({
    orderNumber: ref, lines: [{ productId: product.id, quantity: 1 }],
    paymentMethod: 'MOBILE', customerName: 'Synthetic Buyer', customerPhone: '+255700000001',
    fulfillmentMethod: 'PICKUP', fulfillmentLocation: 'Synthetic shop pickup', ...changes,
  });
  const queue = () => request(http).get(`/api/retail-workspace/fulfillment?slug=${slug}`).set(staff.headers);
  const auth = async (name: string) => {
    const reg = await request(http).post('/api/auth/register')
      .send({ email: `${name}@example.test`, password: 'synthetic-only' }).expect(201);
    return { id: reg.body.user.id, headers: { Authorization: `Bearer ${reg.body.accessToken}` } };
  };

  beforeAll(async () => {
    app = await bootTestApp();
    http = app.getHttpServer();
    db = app.get(DataSource);
  });
  afterAll(async () => { await app?.close(); });
  afterEach(() => jest.restoreAllMocks());
  beforeEach(async () => {
    await resetDb(app);
    const config = app.get(ConfigService);
    config.set('PALMPESA_API_TOKEN', 'mock-only');
    config.set('PALMPESA_CHECKOUT_EMAIL', '');
    config.set('APP_PUBLIC_URL', 'https://erp.example.test');
    [merchant, staff, guest] = await Promise.all([auth('merchant'), auth('prepare-staff'), auth('ordinary-staff')]);
    await db.getRepository(StoreSettings).save({ ownerId: merchant.id, domainSlug: slug, isPublished: true });
    product = (await request(http).post('/api/pos/products').set(merchant.headers)
      .send({ name: 'Synthetic training jersey', sku: 'QA-01', stock: 4, price: 25000, currency: 'TZS' }).expect(201)).body;
    for (const [email, canFulfill] of [['prepare-staff@example.test', true], ['ordinary-staff@example.test', false]]) {
      await request(http).post(`/api/retail-workspace/team?slug=${slug}`).set(merchant.headers)
        .send({ email, role: 'staff', canFulfill }).expect(201);
    }
  });

  it('posts no order or ticket when the store cannot accept mobile or verify a bank transfer', async () => {
    app.get(ConfigService).set('PALMPESA_API_TOKEN', '');
    const store = await request(http).get(`/api/store/${slug}`).expect(200);
    expect(store.body.checkout).toEqual({ mobileMoney: false });
    const provider = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('External requests forbidden'));
    await place().expect(503);
    await place({ paymentMethod: 'BANK' }).expect(400);
    expect(provider).not.toHaveBeenCalled();
    expect(await db.getRepository(PosOrder).countBy({ ownerId: merchant.id })).toBe(0);
    expect(await db.getRepository(WarehousePickTicket).countBy({ ownerId: merchant.id })).toBe(0);
  });

  it('holds one order pending until provider verification, then restores one staff ticket on reload', async () => {
    let tx = '';
    let providerStatus = 'PENDING';
    const provider = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, opts) => {
      if (!String(url).startsWith('https://palmpesa.co.tz/api/v2/async/payments')) throw new Error('External requests forbidden');
      if (opts?.method === 'POST') {
        const body = JSON.parse(String(opts.body));
        tx = body.transaction_id;
        expect(body).toMatchObject({ amount: 25000, currency: 'TZS', phone: '255700000001' });
        return Response.json({ success: true, data: {
          order_id: providerId, transaction_id: tx, status: 'PENDING', amount: 25000, currency: 'TZS',
        } });
      }
      return Response.json({ success: true, data: {
        order_id: providerId, transaction_id: tx, status: providerStatus, amount: 25000, currency: 'TZS',
      } });
    });

    const attempts = await Promise.all([place().expect(201), place().expect(201)]);
    for (const attempt of attempts) {
      expect(attempt.body).toEqual({ orderNumber: ref, paymentState: 'PENDING', amount: 25000, currency: 'TZS' });
    }
    await place({ lines: [{ productId: product.id, quantity: 2 }] }).expect(409);
    expect(provider.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
    const orders = db.getRepository(PosOrder);
    expect(await orders.countBy({ ownerId: merchant.id })).toBe(1);
    const order = await orders.findOneByOrFail({ ownerId: merchant.id });
    const stock = async () => Number((await db.getRepository(PosProduct).findOneByOrFail({ id: product.id })).stock);
    expect(await stock()).toBe(3);
    expect((await queue().expect(200)).body).toEqual([]);
    expect(await db.getRepository(ErpTransaction).countBy({ ownerId: merchant.id })).toBe(0);
    await request(http).post(`/api/retail-workspace/fulfillment/${order.id}/start?slug=${slug}`).set(staff.headers).expect(400);
    await request(http).get(`/api/retail-workspace/fulfillment?slug=${slug}`).set(guest.headers).expect(403);

    const status = (phone: string) => request(http).get(`/api/store/${slug}/orders/${ref}?phone=${encodeURIComponent(phone)}`);
    const callback = () => request(http).post('/api/pos/social-checkout/palmpesa')
      .send({ transaction_id: tx, order_id: providerId, status: 'COMPLETED' });
    const allowRecheck = () => orders.update(order.id, { checkoutPaymentCheckedAt: null });
    await status('0700000002').expect(404);
    expect((await status('0700000001').expect(200)).body.paymentState).toBe('PENDING');
    await allowRecheck();
    await callback().expect(200);
    expect((await status('0700000001').expect(200)).body.paymentState).toBe('PENDING');
    providerStatus = 'COMPLETED';
    await allowRecheck();
    await Promise.all([callback().expect(200), callback().expect(200)]);
    const tracked = (await status('+255700000001').expect(200)).body;
    expect(tracked).toMatchObject({ paymentState: 'PAID', orderNumber: ref, pickTicket: { ticketNumber: `PT-${ref}` } });
    const firstReload = (await queue().expect(200)).body;
    const secondReload = (await queue().expect(200)).body;
    expect(firstReload).toHaveLength(1);
    expect(firstReload[0]).toMatchObject({ id: order.id, fulfillmentStatus: 'NEW', orderNumber: ref });
    expect(secondReload).toEqual(firstReload);
    expect(await db.getRepository(WarehousePickTicket).countBy({ ownerId: merchant.id })).toBe(1);
    expect(await db.getRepository(ErpTransaction).countBy({ ownerId: merchant.id })).toBeGreaterThan(0);
    expect(await stock()).toBe(3);
    expect((await place().expect(201)).body.paymentState).toBe('PAID');
    expect(provider.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
    await request(http).post(`/api/retail-workspace/fulfillment/${order.id}/start?slug=${slug}`).set(staff.headers).expect(201);
    expect((await queue().expect(200)).body[0]).toMatchObject({ fulfillmentStatus: 'PREPARING' });
    expect((await status('0700000001').expect(200)).body.fulfillmentStatus).toBe('PREPARING');
  });
});
