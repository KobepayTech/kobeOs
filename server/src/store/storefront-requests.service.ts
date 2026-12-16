import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { PosProduct } from '../pos/pos.entity';
import { CloudOutboxRecord } from '../cloud-continuity/continuity.entity';
import { StoreSettings } from '../store-settings/store-settings.entity';

export const REQUEST_KIND = 'STOREFRONT_REQUEST' as const;
export interface StorefrontRequestInput {
  requestId: string;
  customerName: string;
  customerPhone: string;
  fulfillmentMethod?: 'PICKUP' | 'DELIVERY';
  deliveryAddress?: string;
  lines: Array<{ productId: string; variantId?: string; quantity: number }>;
}
type RequestState = 'PENDING_SHOP_CONFIRMATION' | 'SHOP_CONFIRMED';
function publicReceipt(row: CloudOutboxRecord) {
  const data = JSON.parse(row.payload);
  const status: RequestState = data.status === 'SHOP_CONFIRMED' ? 'SHOP_CONFIRMED' : 'PENDING_SHOP_CONFIRMATION';
  return { reference: row.id, status, paymentTaken: false, stockReserved: false };
}
@Injectable()
export class StorefrontRequestsService {
  constructor(
    @InjectRepository(StoreSettings) private readonly settings: Repository<StoreSettings>,
    @InjectRepository(PosProduct) private readonly products: Repository<PosProduct>,
    @InjectRepository(CloudOutboxRecord) private readonly outbox: Repository<CloudOutboxRecord>,
  ) {}

  private publishedShop(slug: string) {
    const eligible = (process.env.KOBE_PENDING_STOREFRONTS ?? '').split(',').map(value => value.trim().toLowerCase());
    const normalized = slug.trim().toLowerCase();
    if (!normalized || !eligible.includes(normalized)) return Promise.resolve(null);
    return this.settings.findOneBy({ domainSlug: normalized, isPublished: true });
  }

  async availability(slug: string) {
    const shop = await this.publishedShop(slug);
    if (!shop) return { ready: false, products: [] };
    const rows = await this.products.find({
      where: { ownerId: shop.ownerId, active: true },
      select: { id: true, variants: true }, order: { id: 'ASC' }, take: 1000,
    });
    return { ready: true, products: rows.map(row => ({
      productId: row.id,
      variants: (Array.isArray(row.variants) ? row.variants : [])
        .filter(variant => variant && typeof variant.id === 'string' && typeof variant.name === 'string')
        .map(variant => ({
          id: variant.id, name: variant.name,
          attributes: Object.fromEntries(Object.entries(variant.attributes || {})
            .filter(([name, value]) => name.length > 0 && typeof value === 'string')),
        })),
    })) };
  }

  async submit(slug: string, input: StorefrontRequestInput) {
    const shop = await this.publishedShop(slug);
    if (!shop) throw new NotFoundException('Order requests are not enabled for this shop.');
    const customerName = input.customerName.trim();
    const customerPhone = input.customerPhone.trim();
    if (!customerName || !/^\+?[0-9 ()-]{7,24}$/.test(customerPhone) || customerPhone.replace(/\D/g, '').length < 7) {
      throw new BadRequestException('Enter a name and reachable phone number.');
    }
    const fulfillmentMethod = input.fulfillmentMethod ?? 'PICKUP';
    const deliveryAddress = fulfillmentMethod === 'DELIVERY' ? input.deliveryAddress?.trim() : undefined;
    if (fulfillmentMethod === 'DELIVERY' && !deliveryAddress) throw new BadRequestException('Enter a delivery address.');
    const lineKey = (line: StorefrontRequestInput['lines'][number]) => `${line.productId}:${line.variantId ?? ''}`;
    const lines = [...input.lines].sort((a,b) => lineKey(a).localeCompare(lineKey(b)));
    if (new Set(lines.map(lineKey)).size !== lines.length) throw new BadRequestException('Combine duplicate items before submitting.');
    const details = { customerName, customerPhone, fulfillmentMethod, deliveryAddress, lines: lines.map(({productId,variantId,quantity}) => ({productId,variantId,quantity})) };
    const where = { ownerId: shop.ownerId, kind: REQUEST_KIND, originId: input.requestId };
    const receipt = (row: CloudOutboxRecord) => {
      const saved = JSON.parse(row.payload);
      if (JSON.stringify(saved.details) !== JSON.stringify(details)) throw new ConflictException('This request ID already belongs to a different basket.');
      return publicReceipt(row);
    };
    const existing = await this.outbox.findOneBy(where);
    if (existing) return receipt(existing);
    const products = await this.products.findBy({ ownerId: shop.ownerId, id: In(lines.map(line => line.productId)), active: true });
    const catalogue = new Map(products.map(product => [product.id, product]));
    const titles = lines.map(line => {
      const product = catalogue.get(line.productId);
      if (!product) throw new BadRequestException('Some items are not in this shop’s online catalogue.');
      const variants = product.variants ?? [];
      const variant = line.variantId ? variants.find(option => option.id === line.variantId) : null;
      if ((line.variantId && !variant) || (!line.variantId && variants.length)) {
        throw new BadRequestException('Choose a valid variation for each item.');
      }
      return { id:product.id, variantId:line.variantId, name:variant ? `${product.name} · ${variant.name}` : product.name };
    });
    await this.outbox.createQueryBuilder().insert().values({
      ...where, payload: JSON.stringify({ details, titles }),
    }).orIgnore().execute();
    return receipt(await this.outbox.findOneByOrFail(where));
  }

  async status(reference: string) {
    const row = await this.outbox.findOneBy({ id: reference, kind: REQUEST_KIND });
    if (!row) throw new NotFoundException('Request not found.');
    return publicReceipt(row);
  }

  async confirm(ownerId: string, reference: string) {
    return this.outbox.manager.transaction(async tx => {
      const repo = tx.getRepository(CloudOutboxRecord);
      const row = await repo.findOne({ where: { id: reference, ownerId, kind: REQUEST_KIND }, lock: { mode: 'pessimistic_write' } });
      if (!row) throw new NotFoundException('Request not found.');
      const data = JSON.parse(row.payload);
      if (data.status !== 'SHOP_CONFIRMED') {
        row.payload = JSON.stringify({ ...data, status: 'SHOP_CONFIRMED', confirmedAt: new Date().toISOString() });
        await repo.save(row);
      }
      return publicReceipt(row);
    });
  }

  async inbox(ownerId: string) {
    const records = await this.outbox.find({
      where: { ownerId, kind: REQUEST_KIND }, order: { createdAt: 'DESC' }, take: 100,
    });
    return records.map(row => {
      const { details, titles } = JSON.parse(row.payload);
      return { ...publicReceipt(row), createdAt: row.createdAt, ...details, titles };
    });
  }
}
