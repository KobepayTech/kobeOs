import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { CloudOutboxRecord } from '../src/cloud-continuity/continuity.entity';
import { PosOrder, PosProduct } from '../src/pos/pos.entity';
import { StoreSettings } from '../src/store-settings/store-settings.entity';
import { bootTestApp, resetDb } from './setup';

describe('after-hours storefront request with no local POS peer', () => {
  let app: INestApplication;
  const previous = process.env.KOBE_PENDING_STOREFRONTS;
  const slug = 'synthetic-night-shop';
  beforeAll(async () => { process.env.KOBE_PENDING_STOREFRONTS = slug; app = await bootTestApp(); });
  afterAll(async () => {
    if (previous === undefined) delete process.env.KOBE_PENDING_STOREFRONTS;
    else process.env.KOBE_PENDING_STOREFRONTS = previous;
    await app?.close();
  });
  it('stores one pending request, keeps owner scope, and exposes only confirmation state', async () => {
    await resetDb(app);
    const agent = () => request(app.getHttpServer());
    const register = async (tag: string) => {
      const r = await agent().post('/api/auth/register').send({ email:`${tag}@example.test`, password:'synthetic-only' }).expect(201);
      return { id:r.body.user.id, auth:{ Authorization:`Bearer ${r.body.accessToken}` } };
    };
    const owner = await register('night-owner');
    const other = await register('night-other');
    const db = app.get(DataSource);
    await db.getRepository(StoreSettings).save({ownerId:owner.id,domainSlug:slug,isPublished:true});
    const product = await db.getRepository(PosProduct).save({ownerId:owner.id,name:'Synthetic shirt',sku:'TEST-NIGHT',price:1000,stock:0,active:true,variants:[{id:'blue',name:'Blue',attributes:{Colour:'Blue'},stock:50,price:555,sku:'PRIVATE-SKU'}]});
    const route = '/api/storefront-requests';
    await db.getRepository(PosProduct).save({ownerId:other.id,name:'Other secret item',sku:'OTHER',price:200,stock:5,active:true});
    expect((await agent().get(`${route}/availability/unknown`).expect(200)).body).toEqual({ready:false,products:[]});
    await db.getRepository(StoreSettings).update({ownerId:owner.id}, {isPublished:false});
    expect((await agent().get(`${route}/availability/${slug}`).expect(200)).body).toEqual({ready:false,products:[]});
    await db.getRepository(StoreSettings).update({ownerId:owner.id}, {isPublished:true});
    expect((await agent().get(`${route}/availability/${slug}`).expect('Cache-Control','no-store').expect(200)).body)
      .toEqual({ready:true,products:[{productId:product.id,variants:[{id:'blue',name:'Blue',attributes:{Colour:'Blue'}}]}]});
    const body = {requestId:randomUUID(),customerName:'Synthetic buyer',customerPhone:'0700000000',fulfillmentMethod:'DELIVERY',deliveryAddress:'Synthetic address',lines:[{productId:product.id,variantId:'blue',quantity:1}]};
    const submit = () => agent().post(`${route}/${slug}`).send(body).expect(201);
    await agent().post(`${route}/${slug}`).send({...body,requestId:randomUUID(),lines:[{productId:product.id,variantId:'wrong',quantity:1}]}).expect(400);
    const [first,retry] = await Promise.all([submit(),submit()]);
    expect(first.body).toMatchObject({status:'PENDING_SHOP_CONFIRMATION',paymentTaken:false,stockReserved:false});
    expect(retry.body).toEqual(first.body);
    const ref = first.body.reference;
    expect(await db.getRepository(CloudOutboxRecord).countBy({ownerId:owner.id,kind:'STOREFRONT_REQUEST'})).toBe(1);
    expect(await db.getRepository(PosOrder).countBy({ownerId:owner.id})).toBe(0);
    await agent().get(route).expect(401);
    expect((await agent().get(route).set(other.auth).expect(200)).body).toEqual([]);
    expect((await agent().get(route).set(owner.auth).expect(200)).body).toEqual([expect.objectContaining({reference:ref,customerName:'Synthetic buyer'})]);
    await agent().post(`${route}/${ref}/confirm`).set(other.auth).expect(404);
    await agent().post(`${route}/${ref}/confirm`).set(owner.auth).expect(201);
    await agent().post(`${route}/${ref}/confirm`).set(owner.auth).expect(201);
    expect((await agent().get(`${route}/status/${ref}`).expect(200)).body).toEqual({reference:ref,status:'SHOP_CONFIRMED',paymentTaken:false,stockReserved:false});
    expect((await submit()).body.status).toBe('SHOP_CONFIRMED');
    expect(await db.getRepository(PosOrder).countBy({ownerId:owner.id})).toBe(0);
  });
});
