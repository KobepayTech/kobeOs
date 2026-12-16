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
  lines: Array<{ productId: string; quantity: number }>;
}
@Injectable()
export class StorefrontRequestsService {
  constructor(
    @InjectRepository(StoreSettings) private readonly settings: Repository<StoreSettings>,
    @InjectRepository(PosProduct) private readonly products: Repository<PosProduct>,
    @InjectRepository(CloudOutboxRecord) private readonly outbox: Repository<CloudOutboxRecord>,
  ) {}

  async submit(slug: string, input: StorefrontRequestInput) {
    const eligible = (process.env.KOBE_PENDING_STOREFRONTS ?? '').split(',').map(value => value.trim());
    const normalized = slug.trim().toLowerCase();
    if (!normalized || !eligible.includes(normalized)) throw new NotFoundException('Order requests are not enabled for this shop.');
    const shop = await this.settings.findOneBy({ domainSlug: normalized, isPublished: true });
    if (!shop) throw new NotFoundException('Order requests are not enabled for this shop.');
    const customerName = input.customerName.trim();
    const customerPhone = input.customerPhone.trim();
    if (!customerName || !/^\+?[0-9 ()-]{7,24}$/.test(customerPhone) || customerPhone.replace(/\D/g, '').length < 7) {
      throw new BadRequestException('Enter a name and reachable phone number.');
    }
    const lines = [...input.lines].sort((a,b) => a.productId.localeCompare(b.productId));
    if (new Set(lines.map(line => line.productId)).size !== lines.length) throw new BadRequestException('Combine duplicate items before submitting.');
    const details = { customerName, customerPhone, lines: lines.map(({productId,quantity}) => ({productId,quantity})) };
    const where = { ownerId: shop.ownerId, kind: REQUEST_KIND, originId: input.requestId };
    const receipt = (row: CloudOutboxRecord) => {
      const saved = JSON.parse(row.payload);
      if (JSON.stringify(saved.details) !== JSON.stringify(details)) throw new ConflictException('This request ID already belongs to a different basket.');
      return { reference: row.id, status: 'PENDING_SHOP_CONFIRMATION', paymentTaken: false, stockReserved: false };
    };
    const existing = await this.outbox.findOneBy(where);
    if (existing) return receipt(existing);
    const products = await this.products.findBy({ ownerId: shop.ownerId, id: In(lines.map(line => line.productId)), active: true });
    if (products.length !== lines.length) throw new BadRequestException('Some items are not in this shop’s online catalogue.');
    const titles = products.map(product => ({id:product.id,name:product.name}));
    await this.outbox.createQueryBuilder().insert().values({
      ...where, payload: JSON.stringify({ details, titles }),
    }).orIgnore().execute();
    return receipt(await this.outbox.findOneByOrFail(where));
  }

  async inbox(ownerId: string) {
    const records = await this.outbox.find({
      where: { ownerId, kind: REQUEST_KIND }, order: { createdAt: 'DESC' }, take: 100,
    });
    return records.map(row => {
      const { details, titles } = JSON.parse(row.payload);
      return { reference: row.id, createdAt: row.createdAt, status: 'PENDING_SHOP_CONFIRMATION', ...details, titles };
    });
  }
}
