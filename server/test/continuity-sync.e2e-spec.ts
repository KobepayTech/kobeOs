import { createHmac } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { bootTestApp, resetDb } from './setup';
import { verifiedLalaPhone } from './lala-identity-helper';
import { ContinuityService } from '../src/cloud-continuity/continuity.service';
import { HttpSyncTransport } from '../src/cloud-continuity/continuity-sync.worker';
import {
  ContinuitySyncService,
  type CatalogueSnapshot,
  type MediaPayload,
  type SyncTransport,
} from '../src/cloud-continuity/continuity-sync.service';
import { CloudOutboxRecord, CloudRoomAllotment } from '../src/cloud-continuity/continuity.entity';
import { CommerceProductMedia, ProductSnippet } from '../src/commerce/commerce.entity';
import { HotelBooking, HotelRoom, HotelTenant } from '../src/hotel/hotel.entity';

const SYNC_TOKEN = 'test-continuity-sync-token-at-least-32-chars';
process.env.CONTINUITY_SYNC_TOKEN = SYNC_TOKEN;

/**
 * Continuity sync across two separate databases.
 *
 * Two app instances on two PostgreSQL databases, because a single-database
 * test cannot show that a booking taken while the origin is unreachable
 * actually survives being handed over. The outage case stops the origin app
 * and reconciles over HTTP after restart. Other cases use in-process transport
 * to exercise individual replication and reconciliation failures.
 */
describe('Continuity sync across two databases (e2e)', () => {
  const CLOUD_DB = 'kobeos_cloud_e2e';

  let origin: INestApplication;
  let cloud: INestApplication;
  let originDs: DataSource;
  let cloudDs: DataSource;
  let originSync: ContinuitySyncService;
  let cloudSync: ContinuitySyncService;
  let originContinuity: ContinuityService;
  let cloudContinuity: ContinuityService;
  let transport: SyncTransport;

  beforeAll(async () => {
    origin = await bootTestApp();
    originDs = origin.get(DataSource);

    // Create the cloud database from the origin's connection, then boot a
    // second instance against it. Its own migrations build the schema.
    const exists = await originDs.query('SELECT 1 FROM pg_database WHERE datname = $1', [CLOUD_DB]);
    if (!exists.length) await originDs.query(`CREATE DATABASE "${CLOUD_DB}"`);

    // Overridden by URL, not by DB_DATABASE: the first app's validated env
    // keeps DB_DATABASE for the rest of the process, so a second boot would
    // silently land on the same database — and then every assertion here
    // would pass for the wrong reason, since one database cannot show that a
    // booking survived being handed over. DATABASE_URL is unset in the test
    // env, so it falls through to process.env and actually takes effect.
    const url = `postgres://${process.env.DB_USERNAME ?? 'kobe'}:${process.env.DB_PASSWORD ?? 'kobe'}`
      + `@${process.env.DB_HOST ?? 'localhost'}:${process.env.DB_PORT ?? '5432'}/${CLOUD_DB}`;
    process.env.DATABASE_URL = url;
    process.env.DATABASE_URL_UNPOOLED = url;
    try {
      cloud = await bootTestApp();
    } finally {
      delete process.env.DATABASE_URL;
      delete process.env.DATABASE_URL_UNPOOLED;
    }
    cloudDs = cloud.get(DataSource);

    originSync = origin.get(ContinuitySyncService);
    cloudSync = cloud.get(ContinuitySyncService);
    originContinuity = origin.get(ContinuityService);
    cloudContinuity = cloud.get(ContinuityService);

    // The origin's view of the cloud. Separate databases, so anything that
    // crosses has to go through here.
    transport = {
      pushCatalogue: (snapshot: CatalogueSnapshot) => cloudSync.applyCatalogueSnapshot(snapshot),
      pushMedia: (items: MediaPayload[]) => cloudSync.applyMedia(items).then(() => undefined),
      pullOutbox: (limit: number) => cloudSync.pendingForPeer(limit),
      acknowledge: (ids: string[]) => cloudSync.acknowledgeForPeer(ids).then(() => undefined),
    };
  }, 240_000);

  afterAll(async () => {
    await cloud?.close();
    await origin?.close();
  });

  beforeEach(async () => {
    await resetDb(origin);
    await resetDb(cloud);
  });

  const register = async (app: INestApplication, email: string) => {
    const r = await request(app.getHttpServer()).post('/api/auth/register')
      .send({ email, password: 'secret123' });
    expect(r.status).toBe(201);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  const hotelWithRoom = async (token: string, roomNumber: string) => {
    const http = origin.getHttpServer();
    const hotel = await request(http).post('/api/hotel/properties').set(auth(token))
      .send({ name: 'Continuity Hotel', slug: `sync-${roomNumber}`, currency: 'TZS' });
    expect(hotel.status).toBe(201);
    const room = await request(http).post('/api/hotel/rooms').set(auth(token))
      .send({ hotelId: hotel.body.id, roomNumber, type: 'Double', rate: 45000, capacity: 2 });
    expect(room.status).toBe(201);
    return { hotelId: hotel.body.id as string, roomId: room.body.id as string };
  };

  it('takes reservations in the cloud and reconciles them on the next sync without duplicate bookings', async () => {
    const me = await register(origin, 'sync-lala-booking@e2e.test');
    const { hotelId, roomId } = await hotelWithRoom(me.token, '664');
    await request(origin.getHttpServer()).patch(`/api/lala/hotels/${hotelId}/profile`).set(auth(me.token))
      .send({ policies: { allowCloudRequests: true, freeCancellation: true, cancellationTerms: 'Free until 24 hours before check-in' } }).expect(200);
    await originContinuity.grantRoom(me.id, { hotelId, roomId, fromDate: '2031-08-01', toDate: '2031-08-04' });
    await cloud.listen(0, '127.0.0.1');
    const overHttp = new HttpSyncTransport(await cloud.getUrl(), SYNC_TOKEN);
    await originSync.runOnce(overHttp);

    const http = cloud.getHttpServer();
    const makePassport = async (phone: string) => {
      const phoneToken = await verifiedLalaPhone(cloud, phone);
      const result = await request(http).post('/api/lala-public/passports')
        .send({ phone, phoneToken, name: 'Sample Guest' }).expect(201);
      return result.body.passport.qrToken as string;
    };
    const [firstPhone, secondPhone] = ['+255700000094', '+255700000095'];
    const first = await makePassport(firstPhone);
    const second = await makePassport(secondPhone);
    process.env.LALA_CLOUD_BOOKING_ENABLED = 'true';
    let originStopped = false;
    const restartOrigin = async () => {
      origin = await bootTestApp();
      originDs = origin.get(DataSource);
      originSync = origin.get(ContinuitySyncService);
      originContinuity = origin.get(ContinuityService);
      originStopped = false;
    };
    try {
      await origin.close();
      originStopped = true;
      expect(originDs.isInitialized).toBe(false);
      const stay = { hotelId, roomId, guests: 2, checkIn: '2031-08-01', checkOut: '2031-08-04' };
      const preview = await request(http).get('/api/lala-public/search').query(stay).expect(200);
      expect(preview.body[0].profile).toMatchObject({ freeCancellation: true });
      expect(preview.body[0].availableRooms[0]).toMatchObject({ bookingMode: 'instant' });

      const responses = await Promise.all([first, second].map(passportToken =>
        request(http).post('/api/lala-public/bookings').send({ ...stay, passportToken })));
      expect(responses.map(result => result.status).sort()).toEqual([201, 409]);
      const winnerIndex = responses.findIndex(result => result.status === 201);
      const confirmed = responses[winnerIndex].body.booking;
      expect(confirmed.status).toBe('CONFIRMED');
      const retry = await request(http).post('/api/lala-public/bookings')
        .send({ ...stay, passportToken: [first, second][winnerIndex] }).expect(201);
      expect(retry.body.booking.id).toBe(confirmed.id);

      const pending = await request(http).post('/api/lala-public/bookings')
        .send({ ...stay, checkIn: '2031-08-04', checkOut: '2031-08-05', passportToken: second }).expect(201);
      expect(pending.body.booking.status).toBe('PENDING');
      const queued = await overHttp.pullOutbox(10);
      expect(queued).toHaveLength(2);

      await restartOrigin();
      expect(await originDs.getRepository(HotelBooking).count()).toBe(0);
      await originSync.runOnce(overHttp);
      await originSync.runOnce(overHttp);
      const imported = await originDs.getRepository(HotelBooking).find();
      expect(imported).toHaveLength(2);
      expect(imported.filter(booking => booking.cloudOriginId === confirmed.id)).toHaveLength(1);
      expect(await overHttp.pullOutbox(10)).toHaveLength(0);
      const pendingImport = imported.find(booking => booking.cloudOriginId === pending.body.booking.id)!;
      expect(pendingImport.status).toBe('PENDING');

      await request(origin.getHttpServer()).patch(`/api/lala/hotels/${hotelId}/cloud-requests/${pendingImport.id}`)
        .set(auth(me.token)).send({ status: 'CONFIRMED' }).expect(200);
      await originSync.runOnce(overHttp);
      const trips = await request(http).get(`/api/lala-public/passports/${second}`).expect(200);
      expect(trips.body.activeBookings).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: pending.body.booking.id, status: 'CONFIRMED' }),
      ]));
    } finally {
      delete process.env.LALA_CLOUD_BOOKING_ENABLED;
      if (originStopped) await restartOrigin();
    }
  });

  it('books through a signed WhatsApp chat and imports the reservation exactly once', async () => {
    const me = await register(origin, 'whatsapp-lala@e2e.test');
    const { hotelId, roomId } = await hotelWithRoom(me.token, 'whatsapp-01');
    await originContinuity.grantRoom(me.id, { hotelId, roomId, fromDate: '2032-08-01', toDate: '2032-08-04' });
    const liveHotel = await hotelWithRoom(me.token, 'whatsapp-live-02');
    await originContinuity.grantRoom(me.id, { ...liveHotel, fromDate: '2032-08-01', toDate: '2032-08-04' });
    await originSync.runOnce(transport);

    const vars = {
      LALA_CLOUD_BOOKING_ENABLED: 'true', LALA_WA_PILOT: 'true', LALA_WA_LIVE: 'false', LALA_WA_LIVE_HOTEL_IDS: '', LALA_WA_PHONE_NUMBER_ID: '12345',
      LALA_WA_ACCESS_TOKEN: 'synthetic-sender-token', LALA_WA_APP_SECRET: 'synthetic-meta-app-secret',
      LALA_WA_VERIFY_TOKEN: 'verify-test-token-24-characters', LALA_WA_QUOTE_SECRET: 'test-only-quote-signature-key-32-characters',
      LALA_WA_GRAPH_VERSION: 'v25.0', LALA_WA_TEST_PHONE_NUMBERS: '255700000090,255700000091',
      LALA_WA_TEST_HOTEL_ID: hotelId,
    };
    const old = Object.fromEntries(Object.keys(vars).map(key => [key, process.env[key]]));
    Object.assign(process.env, vars);
    const phone = '255700000090';
    const outgoing: Array<{
      to?: string; recipient?: string; text?: { body: string }; interactive?: { type?: string; action: {
        sections?: Array<{ rows: Array<{ id: string }> }>; buttons?: Array<{ reply: { id: string } }>;
      } };
    }> = [];
    const realFetch = globalThis.fetch;
    let failNextReply = false;
    const mock = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (!String(url).startsWith('https://graph.facebook.com/')) return realFetch(url, init);
      outgoing.push(JSON.parse(String(init?.body)));
      if (failNextReply) {
        failNextReply = false;
        return new Response('{}', { status: 503 });
      }
      return new Response('{}', { status: 200 });
    });
    const webhook = '/api/lala-whatsapp/webhook';
    const send = (from: string, event: Record<string, unknown>, signature?: string, phoneId = '12345') => {
      const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{
        field: 'messages', value: {
          messaging_product: 'whatsapp', metadata: { phone_number_id: phoneId },
          contacts: [{ wa_id: from, profile: { name: 'Test Lala Guest' } }],
          messages: [{ id: 'test', from, ...event }],
        },
      }] }] });
      return request(cloud.getHttpServer()).post(webhook).type('application/json')
        .set('x-hub-signature-256', signature ?? `sha256=${createHmac('sha256', vars.LALA_WA_APP_SECRET).update(body).digest('hex')}`)
        .send(body);
    };
    const search = { type: 'text', text: { body: 'BOOK Continuity | 2032-08-01 | 2032-08-04 | 2' } };
    try {
      await request(cloud.getHttpServer()).get(webhook)
        .query({ 'hub.mode': 'subscribe', 'hub.verify_token': vars.LALA_WA_VERIFY_TOKEN, 'hub.challenge': '123456' })
        .expect(200, '123456');
      await send(phone, search, 'sha256=invalid').expect(403);
      await send('255799999999', search).expect(200);
      await send(phone, search, undefined, '54321').expect(200);
      expect(outgoing).toHaveLength(0);
      await send(phone, search).expect(200);
      const pick = outgoing[0].interactive!.action.sections![0].rows[0].id;
      await send(phone, { type: 'interactive', interactive: { list_reply: { id: pick } } }).expect(200);
      const confirm = outgoing[1].interactive!.action.buttons![0].reply.id;
      expect(confirm.length).toBeLessThanOrEqual(200);
      const click = { type: 'interactive', interactive: { button_reply: { id: confirm } } };
      await send('255700000091', click).expect(200);
      expect(outgoing[2].text?.body).toMatch(/expired/);
      await send(phone, { ...click, interactive: { button_reply: { id: `${confirm}x` } } }).expect(200);
      expect(await cloudDs.getRepository(HotelBooking).count()).toBe(0);

      await cloudDs.getRepository(HotelRoom).update(roomId, { rate: 46000 });
      await send(phone, click).expect(200);
      expect(outgoing.at(-1)?.text?.body).toMatch(/no longer available/);
      expect(await cloudDs.getRepository(HotelBooking).count()).toBe(0);
      await cloudDs.getRepository(HotelRoom).update(roomId, { rate: 45000 });

      failNextReply = true;
      await send(phone, click).expect(503); // delivery failed after the booking committed
      expect(await cloudDs.getRepository(HotelBooking).count()).toBe(1);
      const first = outgoing.at(-1)?.text?.body;
      expect(first).toMatch(/Test reservation confirmed/);
      await send(phone, click).expect(200);
      expect(outgoing.at(-1)?.text?.body).toBe(first);
      expect(await cloudDs.getRepository(HotelBooking).count()).toBe(1);
      expect(await originDs.getRepository(HotelBooking).count()).toBe(0);
      await originSync.runOnce(transport);
      await originSync.runOnce(transport);
      const rows = await originDs.getRepository(HotelBooking).find();
      expect(rows).toHaveLength(1);
      expect(first).toContain(rows[0].cloudOriginId!);

      // A redelivered confirmation cannot revive a cancelled reservation.
      await cloudDs.getRepository(HotelBooking).update({ roomId }, { status: 'CANCELLED' });
      await send(phone, click).expect(200);
      expect(outgoing.at(-1)?.text?.body).toMatch(/cancelled/);
      expect(await cloudDs.getRepository(HotelBooking).count()).toBe(1);

      // Model live mode with two synthetic hotels and a mocked Meta sender.
      const customer = '255799999999';
      process.env.LALA_WA_LIVE = 'true';
      process.env.LALA_WA_LIVE_HOTEL_IDS = liveHotel.hotelId;
      await send(customer, search).expect(503); // pilot and live simultaneously
      process.env.LALA_WA_PILOT = 'false';
      const from_user_id = 'TZ.Synthetic1234';
      await send('', { ...search, from_user_id }).expect(200);
      expect(outgoing.at(-1)?.recipient).toBe(from_user_id);
      expect(outgoing.at(-1)?.to).toBeUndefined();
      expect(outgoing.at(-1)?.interactive?.type).toBe('request_contact_info');
      const replyCount = outgoing.length;
      await send('', { type: 'contacts', from_user_id, contacts: [{ origin: 'other', phones: [{ wa_id: customer }] }] }).expect(200);
      expect(outgoing).toHaveLength(replyCount);
      await send('', { type: 'contacts', from_user_id, contacts: [{ origin: 'contact_request', phones: [{ wa_id: customer }] }] }).expect(200);
      expect(outgoing.at(-1)?.text?.body).toMatch(/send a new BOOK search/i);
      await send(customer, { ...search, from_user_id }).expect(200);
      const options = outgoing.at(-1)!.interactive!.action.sections![0].rows;
      expect(options).toHaveLength(1);
      await send(customer, { type: 'interactive', from_user_id, interactive: { list_reply: { id: options[0].id } } }).expect(200);
      const liveConfirm = outgoing.at(-1)!.interactive!.action.buttons![0].reply.id;
      await send(customer, { type: 'interactive', from_user_id, interactive: { button_reply: { id: liveConfirm } } }).expect(200);
      expect(outgoing.at(-1)?.text?.body).toMatch(/^Reservation confirmed:/);
      expect(await cloudDs.getRepository(HotelBooking).countBy({ roomId: liveHotel.roomId })).toBe(1);

    } finally {
      mock.mockRestore();
      for (const [key, value] of Object.entries(old)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  describe('the catalogue only carries what the cloud may sell', () => {
    it('omits rooms with no allotment', async () => {
      const me = await register(origin, 'sync-cat-none@e2e.test');
      await hotelWithRoom(me.token, '601');

      const snapshot = await originSync.buildCatalogueSnapshot();
      expect(snapshot.rooms).toHaveLength(0);
      expect(snapshot.allotments).toHaveLength(0);
    });

    it('includes a room once it is allotted, and carries no guest data', async () => {
      const me = await register(origin, 'sync-cat-one@e2e.test');
      const { hotelId, roomId } = await hotelWithRoom(me.token, '602');
      await originContinuity.grantRoom(me.id, {
        hotelId, roomId, fromDate: '2027-08-01', toDate: '2027-08-10',
      });

      const snapshot = await originSync.buildCatalogueSnapshot();
      expect(snapshot.rooms.map((r) => r.id)).toEqual([roomId]);
      expect(snapshot.allotments).toHaveLength(1);
      expect(snapshot.hotels.map((h) => h.id)).toEqual([hotelId]);

      // No guest names, phones or identity documents cross the boundary.
      const serialised = JSON.stringify(snapshot);
      expect(serialised).not.toMatch(/guestName|guestPhone|guestIdNumber|passport/i);
    });

    it('drops a room again once the allotment is acknowledged as released', async () => {
      const me = await register(origin, 'sync-cat-released@e2e.test');
      const { hotelId, roomId } = await hotelWithRoom(me.token, '603');
      const allotment = await originContinuity.grantRoom(me.id, {
        hotelId, roomId, fromDate: '2027-09-01', toDate: '2027-09-05',
      });
      expect((await originSync.buildCatalogueSnapshot()).rooms).toHaveLength(1);

      await originContinuity.requestReclaim(me.id, allotment.id);
      // Still offered while the cloud has not confirmed.
      expect((await originSync.buildCatalogueSnapshot()).rooms).toHaveLength(1);

      await originContinuity.acknowledgeRelease(me.id, allotment.id);
      expect((await originSync.buildCatalogueSnapshot()).rooms).toHaveLength(0);
    });
  });

  describe('applying the catalogue', () => {
    it('lands rooms and allotments in the cloud database', async () => {
      const me = await register(origin, 'sync-apply@e2e.test');
      const { hotelId, roomId } = await hotelWithRoom(me.token, '604');
      await originContinuity.grantRoom(me.id, {
        hotelId, roomId, fromDate: '2027-10-01', toDate: '2027-10-08',
      });

      await transport.pushCatalogue(await originSync.buildCatalogueSnapshot());

      const rooms = await cloudDs.getRepository(HotelRoom).find();
      const allotments = await cloudDs.getRepository(CloudRoomAllotment).find();
      // The hotel itself has to land first — slug is NOT NULL and unique, so
      // a snapshot that dropped it would fail the whole push.
      const hotels = await cloudDs.getRepository(HotelTenant).find();
      expect(hotels.map((h) => h.id)).toEqual([hotelId]);
      expect(hotels[0].slug).toBeTruthy();
      expect(rooms.map((r) => r.id)).toEqual([roomId]);
      expect(allotments).toHaveLength(1);
      expect(allotments[0].status).toBe('ACTIVE');
    });

    it('converges rather than accumulating when pushed repeatedly', async () => {
      const me = await register(origin, 'sync-apply-twice@e2e.test');
      const { hotelId, roomId } = await hotelWithRoom(me.token, '605');
      await originContinuity.grantRoom(me.id, {
        hotelId, roomId, fromDate: '2027-11-01', toDate: '2027-11-04',
      });

      const snapshot = await originSync.buildCatalogueSnapshot();
      await transport.pushCatalogue(snapshot);
      await transport.pushCatalogue(snapshot);
      await transport.pushCatalogue(snapshot);

      expect(await cloudDs.getRepository(HotelRoom).count()).toBe(1);
      expect(await cloudDs.getRepository(CloudRoomAllotment).count()).toBe(1);
    });

    it('does not resurrect allowance the cloud has already spent', async () => {
      // The origin's snapshot says three remain. The cloud has since sold two.
      // Taking the origin's figure would offer those two again — the same
      // defect committedQty prevents locally, arriving over the wire.
      const businessId = '44444444-4444-4444-4444-444444444444';
      const productId = '55555555-5555-5555-5555-555555555555';
      const seed = (ds: DataSource, remaining: number, committed: number) => {
        const repo = ds.getRepository(ProductSnippet);
        return repo.save(repo.create({
          businessId, productId, catalogOwnerId: businessId, name: 'Wire Item',
          price: 2000, currency: 'TZS', stock: 10, active: true, indexedAt: new Date(),
          allocatedQty: 3, remainingQty: remaining, committedQty: committed,
        } as Partial<ProductSnippet>));
      };
      await seed(originDs, 3, 0);
      await seed(cloudDs, 1, 2);

      await transport.pushCatalogue(await originSync.buildCatalogueSnapshot());

      const after = await cloudDs.getRepository(ProductSnippet)
        .findOneByOrFail({ businessId, productId });
      expect(after.remainingQty).toBe(1);
      expect(after.committedQty).toBe(2);
      // Catalogue fields still update.
      expect(Number(after.stock)).toBe(10);
    });
  });

  describe('a booking taken on the cloud reaches the origin', () => {
    const bookingPayload = (roomId: string) => ({
      roomId, guestName: 'Online Guest', guestPhone: '0719000000',
      checkIn: '2027-12-01', checkOut: '2027-12-04', guestCount: 2,
    });

    it('crosses over, once, and is acknowledged', async () => {
      const me = await register(origin, 'sync-booking@e2e.test');
      const { hotelId, roomId } = await hotelWithRoom(me.token, '606');
      await originContinuity.grantRoom(me.id, {
        hotelId, roomId, fromDate: '2027-12-01', toDate: '2027-12-10',
      });
      await transport.pushCatalogue(await originSync.buildCatalogueSnapshot());

      // The cloud takes a reservation while the origin is unreachable.
      await cloudContinuity.recordOutbox(me.id, 'BOOKING', 'wire-1', bookingPayload(roomId));
      expect(await cloudDs.getRepository(CloudOutboxRecord).count()).toBe(1);
      expect(await originDs.getRepository(HotelBooking).count()).toBe(0);

      const result = await originSync.runOnce(transport);

      expect(result).toMatchObject({ pulled: 1, absorbed: 1, failed: 0 });
      const bookings = await originDs.getRepository(HotelBooking).find();
      expect(bookings).toHaveLength(1);
      expect(bookings[0].cloudOriginId).toBe('wire-1');
      expect(bookings[0].status).toBe('CONFIRMED');
      // Pay at the merchant: the reservation is confirmed, no money captured.
      expect(Number(bookings[0].totalAmount)).toBe(0);

      const acked = await cloudDs.getRepository(CloudOutboxRecord).findOneByOrFail({ originId: 'wire-1' });
      expect(acked.syncedAt).toBeTruthy();
    });

    it('is not duplicated when the pass runs again', async () => {
      const me = await register(origin, 'sync-booking-twice@e2e.test');
      const { hotelId, roomId } = await hotelWithRoom(me.token, '607');
      await originContinuity.grantRoom(me.id, {
        hotelId, roomId, fromDate: '2027-12-01', toDate: '2027-12-10',
      });
      await cloudContinuity.recordOutbox(me.id, 'BOOKING', 'wire-2', bookingPayload(roomId));

      await originSync.runOnce(transport);
      const second = await originSync.runOnce(transport);

      // Already acknowledged, so there is nothing left to hand over.
      expect(second.pulled).toBe(0);
      expect(await originDs.getRepository(HotelBooking).count()).toBe(1);
    });

    it('is not duplicated when the acknowledgement was lost', async () => {
      const me = await register(origin, 'sync-booking-lostack@e2e.test');
      const { hotelId, roomId } = await hotelWithRoom(me.token, '608');
      await originContinuity.grantRoom(me.id, {
        hotelId, roomId, fromDate: '2027-12-01', toDate: '2027-12-10',
      });
      await cloudContinuity.recordOutbox(me.id, 'BOOKING', 'wire-3', bookingPayload(roomId));

      // The work lands but the acknowledgement never arrives, so the cloud
      // offers it again on the next pass. This is the case idempotent
      // absorption exists for.
      const lossy: SyncTransport = {
        ...transport,
        acknowledge: async () => { throw new Error('network dropped the ack'); },
      };
      const first = await originSync.runOnce(lossy);
      expect(first.absorbed).toBe(1);

      const second = await originSync.runOnce(transport);
      expect(second.pulled).toBe(1);
      expect(await originDs.getRepository(HotelBooking).count()).toBe(1);
    });

    it('still collects transactions when the catalogue push fails', async () => {
      const me = await register(origin, 'sync-cat-fail@e2e.test');
      const { hotelId, roomId } = await hotelWithRoom(me.token, '609');
      await originContinuity.grantRoom(me.id, {
        hotelId, roomId, fromDate: '2027-12-01', toDate: '2027-12-10',
      });
      await cloudContinuity.recordOutbox(me.id, 'BOOKING', 'wire-4', bookingPayload(roomId));

      const brokenPush: SyncTransport = {
        ...transport,
        pushCatalogue: async () => { throw new Error('catalogue rejected'); },
      };
      const result = await originSync.runOnce(brokenPush);

      // Money already taken matters more than a stale catalogue.
      expect(result.cataloguePushed).toBe(false);
      expect(result.absorbed).toBe(1);
    });

    it('leaves an item it cannot absorb unacknowledged', async () => {
      const me = await register(origin, 'sync-unsupported@e2e.test');
      await cloudContinuity.recordOutbox(me.id, 'ALLOTMENT_RELEASE', 'wire-5', {});

      const result = await originSync.runOnce(transport);

      expect(result).toMatchObject({ pulled: 1, absorbed: 0, failed: 1 });
      // Evidence stays on the cloud rather than being dropped on the floor.
      const row = await cloudDs.getRepository(CloudOutboxRecord).findOneByOrFail({ originId: 'wire-5' });
      expect(row.syncedAt).toBeNull();
    });

    it('does not leave a live reservation when the cancellation arrives first', async () => {
      // Nothing orders the two, and a failed pass retries them independently,
      // so the cancellation can land first. The guest has cancelled either way.
      const me = await register(origin, 'sync-out-of-order@e2e.test');
      const { hotelId, roomId } = await hotelWithRoom(me.token, '611');
      await originContinuity.grantRoom(me.id, {
        hotelId, roomId, fromDate: '2027-12-01', toDate: '2027-12-10',
      });

      await cloudContinuity.recordOutbox(me.id, 'CANCELLATION', 'wire-7', { reason: 'too early' });
      const first = await originSync.runOnce(transport);
      expect(first.absorbed).toBe(1);
      expect(await originDs.getRepository(HotelBooking).count()).toBe(0);

      await cloudContinuity.recordOutbox(me.id, 'BOOKING', 'wire-7', bookingPayload(roomId));
      await originSync.runOnce(transport);

      const booking = await originDs.getRepository(HotelBooking)
        .findOneByOrFail({ cloudOriginId: 'wire-7' });
      expect(booking.status).toBe('CANCELLED');

      // And the claim it was waiting on is settled, so the backlog is honest.
      const health = await originContinuity.syncHealth();
      expect(health).toMatchObject({ status: 'ok', pending: 0 });
    });

    it('carries a cancellation across and applies it once', async () => {
      const me = await register(origin, 'sync-cancel@e2e.test');
      const { hotelId, roomId } = await hotelWithRoom(me.token, '610');
      await originContinuity.grantRoom(me.id, {
        hotelId, roomId, fromDate: '2027-12-01', toDate: '2027-12-10',
      });
      await cloudContinuity.recordOutbox(me.id, 'BOOKING', 'wire-6', bookingPayload(roomId));
      await originSync.runOnce(transport);
      expect(await originDs.getRepository(HotelBooking).count()).toBe(1);

      // The guest cancels online. The cancellation is keyed on the booking.
      await cloudContinuity.recordOutbox(me.id, 'CANCELLATION', 'wire-6', { reason: 'changed plans' });
      const result = await originSync.runOnce(transport);

      expect(result.absorbed).toBe(1);
      const booking = await originDs.getRepository(HotelBooking)
        .findOneByOrFail({ cloudOriginId: 'wire-6' });
      expect(booking.status).toBe('CANCELLED');
    });
  });

  describe('an online order cancelled online', () => {
    it('returns its units and does not sit in the backlog afterwards', async () => {
      const me = await register(origin, 'sync-order-cancel@e2e.test');
      const businessId = me.id;
      const productId = '66666666-6666-6666-6666-666666666666';
      const repo = originDs.getRepository(ProductSnippet);
      await repo.save(repo.create({
        businessId, productId, catalogOwnerId: businessId, name: 'Cancelled Item',
        price: 1500, currency: 'TZS', stock: 8, active: true, indexedAt: new Date(),
        allocatedQty: 4, remainingQty: 1, committedQty: 3,
      } as Partial<ProductSnippet>));

      await cloudContinuity.recordOutbox(me.id, 'CANCELLATION', 'wire-order-1', {
        businessId, productId, qty: 2,
      });
      const result = await originSync.runOnce(transport);
      expect(result.absorbed).toBe(1);

      const after = await repo.findOneByOrFail({ businessId, productId });
      // Two units leave committed and return to the allowance, capped at the
      // allocation rather than inflating it.
      expect(after.committedQty).toBe(1);
      expect(after.remainingQty).toBe(3);

      // The applied claim is settled: an exception queue that reads as a
      // permanent critical backlog would train operators to ignore the alert.
      const health = await originContinuity.syncHealth();
      expect(health).toMatchObject({ status: 'ok', pending: 0 });
    });

    it('returns the units once even when the pass repeats', async () => {
      const me = await register(origin, 'sync-order-cancel-twice@e2e.test');
      const businessId = me.id;
      const productId = '77777777-7777-7777-7777-777777777777';
      const repo = originDs.getRepository(ProductSnippet);
      await repo.save(repo.create({
        businessId, productId, catalogOwnerId: businessId, name: 'Replayed Item',
        price: 1500, currency: 'TZS', stock: 8, active: true, indexedAt: new Date(),
        allocatedQty: 4, remainingQty: 1, committedQty: 3,
      } as Partial<ProductSnippet>));

      await cloudContinuity.recordOutbox(me.id, 'CANCELLATION', 'wire-order-2', {
        businessId, productId, qty: 2,
      });
      const lossy: SyncTransport = {
        ...transport,
        acknowledge: async () => { throw new Error('ack lost'); },
      };
      await originSync.runOnce(lossy);
      await originSync.runOnce(transport);

      const after = await repo.findOneByOrFail({ businessId, productId });
      expect(after.committedQty).toBe(1);
      expect(after.remainingQty).toBe(3);
    });
  });

  describe('catalogue images reach the cloud', () => {
    // A 1x1 GIF: small, and a real image rather than bytes pretending to be one.
    const PIXEL = Buffer.from(
      'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64',
    );

    /** A product whose image is served inline, the way quickAdd creates them. */
    const seedProductWithImage = async (token: string, productId: string, owner: string) => {
      const mediaRepo = originDs.getRepository(CommerceProductMedia);
      await mediaRepo.save(mediaRepo.create({
        productId, url: `/api/commerce-public/media/${token}`, kind: 'IMAGE',
        sortOrder: 0, crop: {}, publicToken: token,
        mimeType: 'image/gif', contentBinary: PIXEL,
      } as Partial<CommerceProductMedia>));

      const snippets = originDs.getRepository(ProductSnippet);
      await snippets.save(snippets.create({
        businessId: owner, productId, catalogOwnerId: owner, name: 'Pictured Item',
        price: 5000, currency: 'TZS', stock: 5, active: true, indexedAt: new Date(),
        imageUrl: `/api/commerce-public/media/${token}`,
        allocatedQty: 2, remainingQty: 2, committedQty: 0,
      } as Partial<ProductSnippet>));
    };

    it('asks for the bytes it cannot serve, then serves them', async () => {
      const me = await register(origin, 'sync-image@e2e.test');
      const token = 'tok-image-one';
      await seedProductWithImage(token, '88888888-8888-8888-8888-888888888888', me.id);

      // The catalogue alone leaves the storefront with a broken tile, so the
      // cloud reports the token as missing.
      const snapshot = await originSync.buildCatalogueSnapshot();
      const applied = await cloudSync.applyCatalogueSnapshot(snapshot);
      expect(applied.missingMedia).toEqual([token]);

      const result = await originSync.runOnce(transport);
      expect(result.mediaPushed).toBe(1);

      // The decisive check: the cloud serves the same public URL the catalogue
      // points at, with the same bytes. No URL rewriting, no frontend change.
      const res = await request(cloud.getHttpServer())
        .get(`/api/commerce-public/media/${token}`);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('image/gif');
      expect(Buffer.from(res.body)).toEqual(PIXEL);
    });

    it('does not resend bytes the cloud already holds', async () => {
      const me = await register(origin, 'sync-image-once@e2e.test');
      const token = 'tok-image-two';
      await seedProductWithImage(token, '99999999-9999-9999-9999-999999999999', me.id);

      const first = await originSync.runOnce(transport);
      expect(first.mediaPushed).toBe(1);

      // Bytes are expensive and a pass is frequent; the second pass must carry
      // the catalogue and no images.
      const second = await originSync.runOnce(transport);
      expect(second.mediaPushed).toBe(0);
      expect(second.cataloguePushed).toBe(true);

      expect(await cloudDs.getRepository(CommerceProductMedia).count()).toBe(1);
    });

    it('treats a reference without bytes as still missing', async () => {
      // A catalogue push writes imageUrl, so a media row can exist on the
      // cloud and still render broken. That must count as missing.
      const me = await register(origin, 'sync-image-empty@e2e.test');
      const token = 'tok-image-three';
      await seedProductWithImage(token, '12121212-1212-1212-1212-121212121212', me.id);

      const cloudMedia = cloudDs.getRepository(CommerceProductMedia);
      await cloudMedia.save(cloudMedia.create({
        productId: '12121212-1212-1212-1212-121212121212',
        url: `/api/commerce-public/media/${token}`, kind: 'IMAGE', sortOrder: 0,
        crop: {}, publicToken: token, mimeType: 'image/gif', contentBinary: null,
      } as Partial<CommerceProductMedia>));

      const applied = await cloudSync.applyCatalogueSnapshot(
        await originSync.buildCatalogueSnapshot(),
      );
      expect(applied.missingMedia).toEqual([token]);

      // And the push fills the existing row rather than failing on the unique
      // token, which is what update-then-insert is for.
      await originSync.runOnce(transport);
      const res = await request(cloud.getHttpServer())
        .get(`/api/commerce-public/media/${token}`);
      expect(res.status).toBe(200);
      expect(await cloudMedia.count()).toBe(1);
    });

    it('asks for nothing when the image is an external URL', async () => {
      const me = await register(origin, 'sync-image-external@e2e.test');
      const snippets = originDs.getRepository(ProductSnippet);
      await snippets.save(snippets.create({
        businessId: me.id, productId: '13131313-1313-1313-1313-131313131313',
        catalogOwnerId: me.id, name: 'External Image', price: 1000, currency: 'TZS',
        stock: 3, active: true, indexedAt: new Date(),
        imageUrl: 'https://cdn.example.com/shoe.webp',
        allocatedQty: 1, remainingQty: 1, committedQty: 0,
      } as Partial<ProductSnippet>));

      // Nothing to replicate: the URL does not depend on which instance answers.
      const applied = await cloudSync.applyCatalogueSnapshot(
        await originSync.buildCatalogueSnapshot(),
      );
      expect(applied.missingMedia).toEqual([]);
    });

    it('still collects transactions when the image push fails', async () => {
      const me = await register(origin, 'sync-image-fail@e2e.test');
      const { hotelId, roomId } = await hotelWithRoom(me.token, '620');
      await originContinuity.grantRoom(me.id, {
        hotelId, roomId, fromDate: '2027-12-01', toDate: '2027-12-10',
      });
      await seedProductWithImage('tok-image-four', '14141414-1414-1414-1414-141414141414', me.id);
      await cloudContinuity.recordOutbox(me.id, 'BOOKING', 'wire-img', {
        roomId, guestName: 'Image Guest', guestPhone: '0719000001',
        checkIn: '2027-12-01', checkOut: '2027-12-03', guestCount: 1,
      });

      const brokenMedia: SyncTransport = {
        ...transport,
        pushMedia: async () => { throw new Error('image upload rejected'); },
      };
      const result = await originSync.runOnce(brokenMedia);

      // Pictures are worth less than money already taken.
      expect(result.mediaPushed).toBe(0);
      expect(result.absorbed).toBe(1);
      expect(await originDs.getRepository(HotelBooking).count()).toBe(1);
    });
  });

  describe('the sync endpoints require the machine token', () => {
    const http = () => cloud.getHttpServer();

    it('refuses an unauthenticated pull', async () => {
      expect((await request(http()).get('/api/continuity/outbox')).status).toBe(401);
    });

    it('refuses a wrong token', async () => {
      const res = await request(http()).get('/api/continuity/outbox')
        .set({ 'x-continuity-token': 'not-the-token-but-the-same-length-ish' });
      expect(res.status).toBe(401);
    });

    it('accepts the configured token', async () => {
      const res = await request(http()).get('/api/continuity/outbox')
        .set({ 'x-continuity-token': SYNC_TOKEN });
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.items)).toBe(true);
    });

    it('refuses to accept a catalogue without the token', async () => {
      const res = await request(http()).post('/api/continuity/catalogue').send({ rooms: [] });
      expect(res.status).toBe(401);
    });

    it('does not require a user JWT once the machine token is present', async () => {
      const res = await request(http()).post('/api/continuity/outbox/ack')
        .set({ 'x-continuity-token': SYNC_TOKEN })
        .send({ ids: [] });
      expect(res.status).toBe(201);
      expect(res.body.acknowledged).toBe(0);
    });
  });
});
