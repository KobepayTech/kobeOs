import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { bootTestApp, resetDb } from './setup';

describe('Property print-first rent collection on real HTTP routes', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await bootTestApp(); });
  beforeEach(() => resetDb(app));
  afterAll(async () => { await app?.close(); });
  const http = () => request(app.getHttpServer());
  const session = async (email: string) => {
    const r = await http().post('/api/auth/register').send({ email, password: 'synthetic-test-only-pass' }).expect(201);
    return { Authorization: `Bearer ${r.body.accessToken}` };
  };
  const fixture = async () => {
    const owner = await session('print-property-owner@example.test');
    const other = await session('unrelated-owner@example.test');
    const post = (route: string, data: object = {}) => http().post(`/api/property/${route}`).set(owner).send(data);
    const p = (await post('properties', {name:'Synthetic Property',type:'residential'}).expect(201)).body;
    const unit = (await post('units', {propertyId:p.id,unitNumber:'101',rentAmount:350000,currency:'TZS'}).expect(201)).body;
    const tenant = (await post('tenants', {unitId:unit.id,name:'Synthetic Tenant',phone:'0700000001'}).expect(201)).body;
    await post('leases',{unitId:unit.id,tenantId:tenant.id,startDate:'2026-01-01',endDate:'2027-01-01',monthlyRent:350000,billingMonths:1}).expect(201);
    const invoice = (await post('intelligence/invoices',{period:'2026-01'}).expect(201)).body.charges[0];
    expect((await post('intelligence/invoices',{period:'2026-01'}).expect(201)).body.created).toBe(0);
    const partnerCode = 'SYNTHETIC-CASHIER';
    await post('payment-orders/partners',{name:'Synthetic Cash Desk',type:'AGENT',partnerCode,pin:'91234567'}).expect(201);
    const partner = await http().post('/api/property/collection/login').send({partnerCode,pin:'91234567'}).expect(201);
    const cashier = {'x-property-agent-session':partner.body.sessionToken};
    const payment = {amountReceived:50000,channel:'CASH',idempotencyKey:randomUUID()};
    const redeem = (token: string, payload = payment) => http().post('/api/property/collection/orders/' + token + '/redeem').set(cashier).send(payload);
    return {owner, other, post, invoice, tenant, unit, payment, redeem, cashier, path:'payment-orders/prepare/' + invoice.id};
  };
  it('requires owner print confirmation, then records one cashier payment and issues one inactive balance', async () => {
    const {other,post,cashier,owner,redeem,payment,path} = await fixture();
    const [draft,retry] = await Promise.all([post(path).expect(201),post(path).expect(201)]);
    expect(draft.body).toMatchObject({status:'CREATED',expectedAmount:350000});
    expect(retry.body.id).toBe(draft.body.id);
    const {id,code} = draft.body;
    expect((await http().get('/api/property/collection/orders/' + code).set(cashier).expect(200)).body.status).toBe('CREATED');
    await redeem(code).expect(400);
    await http().post('/api/property/payment-orders/' + id + '/printed').set(other).expect(404);
    expect((await post('payment-orders/' + id + '/printed').expect(201)).body.status).toBe('ACTIVE');
    expect((await post('payment-orders/' + id + '/printed').expect(201)).body.id).toBe(id);
    const [paid,repeated] = await Promise.all([redeem(code).expect(201),redeem(code).expect(201)]);
    expect(repeated.body.receiptId).toBe(paid.body.receiptId);
    await redeem(code,{...payment,amountReceived:70000}).expect(409);
    await redeem(code,{...payment,idempotencyKey:randomUUID()}).expect(400);
    const ledger = (await http().get('/api/property/payments').set(owner).expect(200)).body;
    expect(ledger).toHaveLength(1);
    expect(Number(ledger[0].amount)).toBe(50000);
    const listed = (await http().get('/api/property/payment-orders').set(owner).expect(200)).body;
    expect(listed.filter(o=>o.status==='CREATED')).toHaveLength(1);
    const balance=(await post(path).expect(201)).body;
    expect(balance).toMatchObject({status:'CREATED',expectedAmount:300000});
    expect(balance.code).not.toBe(code);
    await redeem(balance.code,{...payment,idempotencyKey:randomUUID()}).expect(400);

    await post('payment-orders/redemptions/' + paid.body.receiptId + '/reverse', { reason:'Synthetic correction' }).expect(201);
    // Even when the invoice returns to its original balance, neither old QR can collect.
    await redeem(code,{...payment,idempotencyKey:randomUUID()}).expect(400);
    await post('payment-orders/' + balance.id + '/printed').expect(400);
    const corrected = (await post(path).expect(201)).body;
    expect(corrected).toMatchObject({status:'CREATED',expectedAmount:350000});
    expect(corrected.code).not.toBe(code);
    expect(corrected.code).not.toBe(balance.code);
  });
  it('records one direct owner payment and invalidates the old printed code', async () => {
    const {post,invoice,tenant,unit,owner,redeem,path} = await fixture();
    const original = (await post(path).expect(201)).body;
    await post('payment-orders/' + original.id + '/printed').expect(201);
    const payload = {chargeId:invoice.id,tenantId:tenant.id,unitId:unit.id,amount:50000,currency:'TZS',forMonth:'2026-01-01',paidAt:'2026-01-10',method:'Cash',idempotencyKey:randomUUID()};
    const [paid,retry] = await Promise.all([post('payments',payload).expect(201),post('payments',payload).expect(201)]);
    expect(retry.body.id).toBe(paid.body.id);
    await redeem(original.code).expect(400);
    await post('payment-orders/' + original.id + '/printed').expect(400);
    const listed = (await http().get('/api/property/payment-orders').set(owner).expect(200)).body;
    expect(listed.filter(o => o.status === 'CREATED')).toHaveLength(1);
    const balance=(await post(path).expect(201)).body;
    expect(balance).toMatchObject({status:'CREATED',expectedAmount:300000});
    expect(balance.code).not.toBe(original.code);
    expect((await http().get('/api/property/payments').set(owner).expect(200)).body).toHaveLength(1);
  });
});
