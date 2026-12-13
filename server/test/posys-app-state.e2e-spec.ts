import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { bootTestApp, resetDb } from './setup';

describe('POSys snapshot owner and revision', () => {
  let app: INestApplication;
  const shape = (marker: string) => ({ seeded: true, properties: [{id: 'p1', name: marker, units: []}],
    tokens: {}, payments: [], reminders: [], hotel: { rooms: [], stays: [] } });
  const url = '/api/app-state/posys';
  beforeAll(async () => { app = await bootTestApp(); });
  afterAll(async () => { await app?.close(); });
  it('rejects stale, malformed and cross-owner saves atomically', async () => {
    await resetDb(app);
    const http = app.getHttpServer();
    const login = async (email: string) => (await request(http).post('/api/auth/register')
      .send({ email, password: 'secret123' }).expect(201)).body;
    const a = await login('posys-revision-a@e2e.test');
    const b = await login('posys-revision-b@e2e.test');
    const read = (x: typeof a) => request(http).get(url).set('Authorization', 'Bearer ' + x.accessToken);
    const save = (x: typeof a, payload: object) =>
      request(http).put(url).set('Authorization', 'Bearer ' + x.accessToken).send(payload);
    const body = (owner: string, rev: string|null, marker: string) =>
      ({ expectedOwnerId: owner, expectedUpdatedAt: rev, value: shape(marker) });
    await request(http).get(url).expect(401);
    expect((await read(a).expect(200)).body).toEqual({ key: 'posys', ownerId: a.user.id, value: null, updatedAt: null });
    await save(a, { value: shape('legacy write') }).expect(403);
    await save(a, { ...body(a.user.id, null, 'bad snapshot'), value: {invalid: true} }).expect(400);
    await save(a, body(a.user.id, 'invalid', 'invalid version')).expect(400);
    await save(b, body(a.user.id, null, 'cross owner')).expect(403);
    const created = (await save(a, body(a.user.id, null, 'first snapshot')).expect(200)).body;
    expect(created.updatedAt).toEqual(expect.any(String));
    await save(a, body(a.user.id, null, 'stale create')).expect(409);
    const sends = await Promise.all([save(a, body(a.user.id, created.updatedAt, 'one')),save(a, body(a.user.id, created.updatedAt, 'two'))]);
    expect(sends.map(x => x.status).sort()).toEqual([200,409]);
    const winner = sends.find(x => x.status === 200)!.body;
    expect(winner.updatedAt).not.toBe(created.updatedAt);
    expect((await read(a).expect(200)).body).toEqual(winner);
    expect((await read(b).expect(200)).body.value).toBeNull();
    const unaffected = await request(http).put('/api/app-state/other-app')
      .set('Authorization', 'Bearer ' + a.accessToken).send({value:{works:true}}).expect(200);
    expect(unaffected.body.value).toEqual({works:true});
  });
});
