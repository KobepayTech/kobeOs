import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { BeemService } from '../src/notifications/beem.service';
import { bootTestApp, resetDb } from './setup';

describe('Phone OTP signup and returning sign-in', () => {
  let app: INestApplication;
  let provider: BeemService;
  let code: string;
  const phone = '+255700000001';
  const path = '/api/auth/phone';
  const enable = process.env.KOBE_PHONE_OTP_ENABLED;

  beforeAll(async () => { app = await bootTestApp(); provider = app.get(BeemService); });
  beforeEach(async () => {
    await resetDb(app);
    process.env.KOBE_PHONE_OTP_ENABLED = 'true';
    jest.spyOn(provider, 'isConfigured').mockReturnValue(true);
    jest.spyOn(provider, 'sendSms').mockImplementation(async (number, body) => {
      expect(number).toBe(phone);
      code = body.match(/\d{6}/)![0];
      return { ok: true };
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    if (enable === undefined) delete process.env.KOBE_PHONE_OTP_ENABLED;
    else process.env.KOBE_PHONE_OTP_ENABLED = enable;
  });
  afterAll(async () => { await app?.close(); });

  const http = () => request(app.getHttpServer());
  const openCooldown = () => app.get(DataSource).query(
    "UPDATE auth_phone_codes SET issued_at=now()-interval '61 seconds' WHERE phone=$1", [phone],
  );

  it('creates once, binds code to purpose and logs the same phone account back in', async () => {
    expect((await http().get('/api/auth/sign-in-methods').expect(200)).body.phoneCode).toEqual({ enabled: true });
    await http().post(path + '/request').send({ phone: '0700000001', language: 'sw', intent: 'signup' }).expect(201);
    await http().post(path + '/request').send({ phone, intent: 'signin' }).expect(429);
    await http().post(path + '/verify').send({ phone, code, intent: 'signin' }).expect(401);
    const signup = await http().post(path + '/verify').send({ phone, code, intent: 'signup', displayName: 'Amina' }).expect(201);
    expect(signup.body.user).toMatchObject({ phone, displayName: 'Amina' });
    await http().post(path + '/verify').send({ phone, code, intent: 'signup', displayName: 'Amina' }).expect(401);
    await http().post(path + '/request').send({ phone, intent: 'signin' }).expect(429);
    await openCooldown();
    await http().post(path + '/request').send({ phone, intent: 'signin' }).expect(201);
    const login = await http().post(path + '/verify').send({ phone, code, intent: 'signin' }).expect(201);
    expect(login.body.user.id).toBe(signup.body.user.id);
  });

  it('does not accidentally create an account when the user chooses to sign in', async () => {
    await http().post(path + '/request').send({ phone, intent: 'signin' }).expect(201);
    await http().post(path + '/verify').send({ phone, code, intent: 'signin' }).expect(401);
    const [row] = await app.get(DataSource).query('SELECT count(*)::int AS n FROM users WHERE phone=$1', [phone]);
    expect(row.n).toBe(0);
  });

  it('keeps legacy phone-password accounts on their existing sign-in path', async () => {
    await http().post('/api/auth/register').send({ phone: '0700000001', password: 'legacy-pass123', displayName: 'Legacy' }).expect(201);
    await http().post(path + '/request').send({ phone, intent: 'signup' }).expect(201);
    await http().post(path + '/verify').send({ phone, code, intent: 'signup', displayName: 'Amina' }).expect(409);
    await http().post('/api/auth/login').send({ identifier: '0700000001', password: 'legacy-pass123' }).expect(201);
  });

  it('limits guesses and prevents verification or rapid re-send after failed delivery', async () => {
    await http().post(path + '/request').send({ phone, intent: 'signup' }).expect(201);
    const wrong = code === '000001' ? '000002' : '000001';
    for (let i = 0; i < 5; i++) {
      await http().post(path + '/verify').send({ phone, code: wrong, intent: 'signup', displayName: 'Amina' }).expect(401);
    }
    await http().post(path + '/verify').send({ phone, code, intent: 'signup', displayName: 'Amina' }).expect(401);
    await openCooldown();
    jest.spyOn(provider, 'sendSms').mockResolvedValueOnce({ ok: false });
    await http().post(path + '/request').send({ phone, intent: 'signup' }).expect(503);
    await http().post(path + '/request').send({ phone, intent: 'signup' }).expect(429);
  });

  it('advertises that SMS is unavailable and never calls the provider when disabled', async () => {
    process.env.KOBE_PHONE_OTP_ENABLED = 'false';
    expect((await http().get('/api/auth/sign-in-methods').expect(200)).body.phoneCode).toEqual({ enabled: false });
    await http().post(path + '/request').send({ phone, intent: 'signin' }).expect(503);
    expect(provider.sendSms).not.toHaveBeenCalled();
  });
});
