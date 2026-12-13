import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppEntitlement } from '../src/app-marketplace/app-entitlement.entity';
import { OsLicense, OS_LICENSE_PRICES } from '../src/license/os-license.entity';
import { bootTestApp, resetDb } from './setup';

describe('Subscription billing overview (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let db: DataSource;
  let config: ConfigService;

  beforeAll(async () => {
    app = await bootTestApp();
    http = app.getHttpServer();
    db = app.get(DataSource);
    config = app.get(ConfigService);
  });
  afterAll(async () => { await app?.close(); });
  beforeEach(async () => {
    await resetDb(app);
    config.set('PALMPESA_API_TOKEN', '');
    config.set('PAYPAL_CLIENT_ID', '');
    config.set('PAYPAL_CLIENT_SECRET', '');
    config.set('PAYPAL_ENV', 'sandbox');
  });

  const signUp = async (email: string) => {
    const response = await request(http).post('/api/auth/register').send({ email, password: 'test-password' }).expect(201);
    return { id: response.body.user.id as string, auth: { Authorization: `Bearer ${response.body.accessToken}` } };
  };

  it('requires a signed-in account for both billing routes', async () => {
    await request(http).get('/api/license/billing').expect(401);
    await request(http).get('/api/app-marketplace/billing').expect(401);
  });

  it('reports disabled methods even with no module entitlement and does not create one', async () => {
    const user = await signUp('billing-empty@example.test');
    const res = await request(http).get('/api/app-marketplace/billing').set(user.auth).expect(200)
      .expect('Cache-Control', 'no-store');
    expect(res.body).toEqual({
      trialDays: 14, periodDays: 30, priceTzs: 25_000, priceUsd: 10,
      paymentMethods: { palmPesa: 'unavailable', paypal: 'unavailable' },
    });
    expect(await db.getRepository(AppEntitlement).countBy({ userId: user.id })).toBe(0);
  });

  it('distinguishes a configured sandbox from a configured live method without disclosing keys', async () => {
    const user = await signUp('billing-modes@example.test');
    config.set('PALMPESA_API_TOKEN', 'synthetic-mobile-secret-do-not-display');
    config.set('PAYPAL_CLIENT_ID', 'synthetic-paypal-id-do-not-display');
    config.set('PAYPAL_CLIENT_SECRET', 'synthetic-paypal-secret-do-not-display');
    const res = await request(http).get('/api/app-marketplace/billing').set(user.auth).expect(200);
    expect(res.body.paymentMethods).toEqual({ palmPesa: 'configured', paypal: 'test' });
    expect(JSON.stringify(res.body)).not.toContain('do-not-display');
    config.set('PAYPAL_ENV', 'live');
    const live = await request(http).get('/api/app-marketplace/billing').set(user.auth).expect(200);
    expect(live.body.paymentMethods.paypal).toBe('configured');
  });

  it('shows the signed-in account’s introductory trial, not another customer’s plan or token', async () => {
    const [first, second] = await Promise.all([signUp('billing-first@example.test'), signUp('billing-second@example.test')]);
    const established = await request(http).post('/api/license/start-trial').set(first.auth).expect(201);
    const before = await request(http).get('/api/license/billing').set(second.auth).expect(200);
    expect(before.body.current).toBeNull();
    const res = await request(http).get('/api/license/billing').set(first.auth).expect(200)
      .expect('Cache-Control', 'no-store');
    expect(res.body).toEqual({
      introductoryTrialDays: 7, periodDays: 30, priceTzs: OS_LICENSE_PRICES, paymentMethod: 'unavailable',
      current: { plan: 'trial', status: 'active', introductoryTrial: true, expiresAt: established.body.expiresAt },
    });
    expect(JSON.stringify(res.body)).not.toContain(established.body.token);
  });

  it('reports a past license as expired without rewriting the billing record', async () => {
    const user = await signUp('billing-expired@example.test');
    const repo = db.getRepository(OsLicense);
    const expiresAt = new Date(Date.now() - 86_400_000);
    const source = await repo.save(repo.create({
      userId: user.id, plan: 'pro', status: 'active', amountTzs: 10000,
      transactionId: 'synthetic-expired-test', licenseToken: 'synthetic-token', expiresAt,
    }));
    const res = await request(http).get('/api/license/billing').set(user.auth).expect(200);
    expect(res.body.current).toEqual({ plan: 'pro', status: 'expired', introductoryTrial: false, expiresAt: expiresAt.getTime() });
    expect((await repo.findOneByOrFail({ id: source.id })).status).toBe('active');
  });
});
