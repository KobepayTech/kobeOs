import { INestApplication } from '@nestjs/common';
import sharp from 'sharp';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { MediaAsset } from '../src/media/media.entity';
import { PosProduct } from '../src/pos/pos.entity';
import { StoreSettings } from '../src/store-settings/store-settings.entity';
import { bootTestApp, resetDb } from './setup';

describe('Retail web product photos', () => {
  let app: INestApplication;
  let db: DataSource;
  let http: ReturnType<INestApplication['getHttpServer']>;
  const slug = 'johsport-photo-test';
  const catalogue = `/api/retail-workspace/product-photos`;
  beforeAll(async () => {
    app = await bootTestApp();
    db = app.get(DataSource);
    http = app.getHttpServer();
  });
  afterAll(async () => { await app?.close(); });

  it('allows just the shop owner, validates bytes and size, and publishes the WebP without touching inventory', async () => {
    await resetDb(app);
    const register = async (name: string) => {
      const email = `${name}@example.test`;
      const result = await request(http).post('/api/auth/register').send({ email, password: 'synthetic-only' }).expect(201);
      return { email, id: result.body.user.id, auth: { Authorization: `Bearer ${result.body.accessToken}` } };
    };
    const [owner, manager, other] = await Promise.all(['photo-owner', 'photo-manager', 'photo-other'].map(register));
    await db.getRepository(StoreSettings).save({ ownerId: owner.id, domainSlug: slug, isPublished: true });
    const addProduct = async (actor: typeof owner, name: string) => (await request(http).post('/api/pos/products').set(actor.auth)
      .send({ name, sku: 'TEST-1', stock: 4, price: 25000, currency: 'TZS' }).expect(201)).body as PosProduct;
    const product = await addProduct(owner, 'Training jersey');
    const otherProduct = await addProduct(other, 'Other shop');
    await request(http).post(`/api/retail-workspace/team?slug=${slug}`).set(owner.auth)
      .send({ email: manager.email, role: 'manager' }).expect(201);

    const list = () => request(http).get(`${catalogue}?slug=${slug}&search=test-1`);
    await list().set(manager.auth).expect(403);
    expect((await list().set(owner.auth).expect(200)).body).toEqual([
      expect.objectContaining({ id: product.id, name: 'Training jersey', sku: 'TEST-1' }),
    ]);
    const upload = (id = product.id) => request(http).post(`${catalogue}/${id}?slug=${slug}`);
    const png = await sharp({ create: { width: 12, height: 12, channels: 3, background: 'orange' } }).png().toBuffer();
    await upload().attach('file', png, 'test.png').expect(401);
    await upload().set(manager.auth).attach('file', png, 'test.png').expect(403);
    await upload().set(other.auth).attach('file', png, 'test.png').expect(403);
    await upload(otherProduct.id).set(owner.auth).attach('file', png, 'test.png').expect(404);
    await upload().set(owner.auth).attach('file', Buffer.from('not an image'), 'test.png').expect(400);
    await upload().set(owner.auth).attach('file', Buffer.alloc(10 * 1024 * 1024 + 1), 'test.png').expect(413);
    expect(await db.getRepository(MediaAsset).countBy({ ownerId: owner.id })).toBe(0);

    const result = await upload().set(owner.auth).attach('file', png, 'test.png').expect(201);
    expect(result.body).toEqual({ id: product.id, imageUrl: expect.stringMatching(/^\/api\/media-public\//) });
    const photo = await request(http).get(result.body.imageUrl).expect('Content-Type', 'image/webp').expect(200);
    expect((await sharp(photo.body).metadata()).format).toBe('webp');
    const publicStore = await request(http).get(`/api/store/${slug}`).expect(200);
    expect(publicStore.body.products).toEqual(expect.arrayContaining([expect.objectContaining({
      id: product.id, imageUrl: result.body.imageUrl, stock: 4,
    })]));
    const saved = await db.getRepository(PosProduct).findOneByOrFail({ id: product.id });
    expect(Number(saved.price)).toBe(25000);
    expect(saved.stock).toBe(4);
    expect(saved.imageUrls).toContain(result.body.imageUrl);
  });
});
