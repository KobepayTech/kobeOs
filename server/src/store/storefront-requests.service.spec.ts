import { ConflictException, NotFoundException } from '@nestjs/common';
import { StorefrontRequestsService } from './storefront-requests.service';

describe('durable after-hours storefront requests', () => {
  const previous = process.env.KOBE_PENDING_STOREFRONTS;
  beforeEach(() => { process.env.KOBE_PENDING_STOREFRONTS = 'synthetic-shop'; });
  afterEach(() => {
    if (previous === undefined) delete process.env.KOBE_PENDING_STOREFRONTS;
    else process.env.KOBE_PENDING_STOREFRONTS = previous;
  });
  it('deduplicates a retry without a stock mutation or payment and scopes inbox reads', async () => {
    let saved: any;
    const insert = { insert: () => insert, values: jest.fn(value => { saved ??= { ...value, id:'ref', createdAt:new Date() }; return insert; }),
      orIgnore: () => insert, execute: async () => ({}) };
    const outbox = { findOneBy: jest.fn(async () => saved), findOneByOrFail: async () => saved, createQueryBuilder: () => insert,
      find: jest.fn(async query => query.where.ownerId === saved.ownerId ? [saved] : []) };
    const products = { findBy: jest.fn(async () => [{ id:'p1', name:'Sample jersey' }]) };
    const settings = { findOneBy: jest.fn(async () => ({ ownerId:'owner-a' })) };
    const service = new StorefrontRequestsService(settings as never, products as never, outbox as never);
    const input = { requestId:'synthetic-id', customerName:'Test buyer', customerPhone:'0700000000',lines:[{productId:'p1',quantity:2}] };
    await expect(service.submit('inactive-shop', input)).rejects.toBeInstanceOf(NotFoundException);
    expect(settings.findOneBy).not.toHaveBeenCalled();
    const first = await service.submit('synthetic-shop', input);
    expect(first).toMatchObject({ reference:'ref',status:'PENDING_SHOP_CONFIRMATION',paymentTaken:false,stockReserved:false });
    expect(await service.submit('synthetic-shop', input)).toEqual(first);
    await expect(service.submit('synthetic-shop', { ...input, lines:[{productId:'p1',quantity:3}] })).rejects.toBeInstanceOf(ConflictException);
    expect(insert.values).toHaveBeenCalledTimes(1);
    expect(products.findBy).toHaveBeenCalledWith(expect.objectContaining({ ownerId:'owner-a',active:true }));
    expect(await service.inbox('owner-b')).toEqual([]);
    expect(await service.inbox('owner-a')).toEqual([expect.objectContaining({ reference:'ref',customerName:'Test buyer' })]);
  });
});
