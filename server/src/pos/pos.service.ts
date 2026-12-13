import { UserOnboarding } from '../onboarding/onboarding.entity';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, IsNull, Not, Repository } from 'typeorm';
import { CheckoutPaymentDetails, PosOrder, PosOrderItem, PosProduct } from './pos.entity';
import { CreateOrderDto, CreateProductDto, UpdateOrderDto, UpdateProductDto } from './dto/pos.dto';
import { ReceiptService } from './receipt.service';
import { PickTicketService } from '../warehouse/pick-ticket.service';
import { DiscountEngine } from '../discounts/discount-engine.service';
import { CreditService } from '../credit/credit.service';
import { JournalService } from '../erp/journal.service';
import { PosGateway } from './pos.gateway';
import { repairCatalogImages } from '../media/repair-catalog-images';
import { AuditService } from '../audit/audit.service';
import { ProductSnippet } from '../commerce/commerce.entity';
import { LiveComment, LivePin, LiveSession } from '../live-sales/live-sale.entity';
import { LoyaltyCustomer, LoyaltyPointsEntry } from '../erp/erp.entity';
import { Coupon } from '../discounts/discount.entity';
import type { PalmPesaCheckoutPayment } from '../creators/palmpesa.service';
import { CLOUD_COMMITTED_FOR_PRODUCT_SQL } from '../cloud-continuity/continuity.rules';

@Injectable()
export class ProductsService {
  constructor(@InjectRepository(PosProduct) private readonly repo: Repository<PosProduct>, private readonly audit: AuditService) {}

  async list(uid: string, page = 1, limit = 500) {
    const safeLimit = Math.min(1000, Math.max(1, limit));
    const rows = await this.repo.find({ where: { ownerId: uid }, order: { name: 'ASC' }, skip: (page - 1) * safeLimit, take: safeLimit });
    return repairCatalogImages(this.repo, uid, rows);
  }

  async get(uid: string, id: string) {
    const item = await this.repo.findOne({ where: { id, ownerId: uid } });
    if (!item) throw new NotFoundException();
    return item;
  }

  async photoIssues(uid: string) {
    return this.repo.createQueryBuilder('product').select(['product.id', 'product.name', 'product.photoRepair'])
      .where('product."ownerId" = :uid', { uid })
      .andWhere('jsonb_array_length(product."photoRepair"->\'unresolved\') > 0').take(500).getMany();
  }

  async retryPhoto(uid: string, id: string) {
    const row = await this.get(uid, id);
    await repairCatalogImages(this.repo, uid, [row], true);
    await this.audit.log({ action: 'UPDATE', entityType: 'product_photo_repair', entityId: id, userId: uid,
      metadata: { unresolvedCount: row.photoRepair?.unresolved.length ?? 0 } });
    return row;
  }

  async create(uid: string, dto: CreateProductDto) {
    // Direct catalogue creation is deliberately treated as a Quick Add
    // import. PO-origin products must be created by the receiving workflow so
    // stock and costs remain linked to the purchase order.
    const sku = dto.sku?.trim() || (await this.generateSku(uid, dto.name));
    const product = await this.repo.save(this.repo.create({
      ...dto,
      sku,
      ownerId: uid,
      sourceType: dto.sourceType ?? 'QUICK_ADD_IMPORT',
    }));
    await repairCatalogImages(this.repo, uid, [product]);
    return product;
  }

  /**
   * Sellers shouldn't have to invent a SKU to list a product, so one is derived
   * from the name (first letters + a random suffix) and checked for collisions
   * within the owner's catalogue.
   */
  private async generateSku(uid: string, name: string) {
    const prefix = (name ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase() || 'PROD';
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const candidate = `${prefix}-${Math.floor(100000 + Math.random() * 900000)}`;
      if (!(await this.repo.findOne({ where: { ownerId: uid, sku: candidate } }))) return candidate;
    }
    return `${prefix}-${Date.now().toString(36).toUpperCase()}`;
  }

  /**
   * A manual stock correction must not take the shelf below what the online
   * continuity layer has been allotted — otherwise an operator recounting
   * downwards silently oversells units the cloud may already have promised.
   *
   * Done under a row lock on the product so it serialises with the till's
   * atomic decrement and with an allotment being granted at the same time.
   */
  async update(uid: string, id: string, dto: UpdateProductDto) {
    const saved = await this.repo.manager.transaction(async (tx) => {
      const repo = tx.getRepository(PosProduct);
      const item = await repo.findOne({ where: { id, ownerId: uid }, lock: { mode: 'pessimistic_write' } });
      if (!item) throw new NotFoundException();

      if (dto.stock !== undefined) {
        const next = Math.floor(Number(dto.stock));
        if (!Number.isFinite(next) || next < 0) throw new BadRequestException('Stock must be zero or more.');
        const committed = await tx.getRepository(ProductSnippet)
          .createQueryBuilder('s')
          .select('COALESCE(SUM(s."remainingQty"), 0)', 'qty')
          .where('s."productId" = :id', { id })
          .getRawOne<{ qty: string }>();
        const reserved = Number(committed?.qty ?? 0);
        if (next < reserved) {
          throw new BadRequestException(
            `Cannot set stock to ${next}: ${reserved} unit(s) are allotted to online booking. Reclaim the allotment first.`,
          );
        }
      }

      Object.assign(item, dto);
      if (dto.imageUrl !== undefined || dto.imageUrls !== undefined) item.photoRepair = null;
      return repo.save(item);
    });
    if (dto.imageUrl !== undefined || dto.imageUrls !== undefined) await repairCatalogImages(this.repo, uid, [saved]);
    return saved;
  }

  async remove(uid: string, id: string) {
    const item = await this.get(uid, id);
    await this.repo.remove(item);
    return { id };
  }
}

@Injectable()
export class OrdersService {
  constructor(
    @InjectRepository(PosOrder) private readonly orders: Repository<PosOrder>,
    @InjectRepository(PosOrderItem) private readonly items: Repository<PosOrderItem>,
    @InjectRepository(PosProduct) private readonly products: Repository<PosProduct>,
    private readonly ds: DataSource,
    private readonly receipts: ReceiptService,
    private readonly pickTickets: PickTicketService,
    private readonly discountEngine: DiscountEngine,
    private readonly credit: CreditService,
    private readonly journal: JournalService,
    private readonly gateway: PosGateway,
  ) {}

  list(uid: string, page = 1, limit = 50) {
    return this.orders.find({ where: { ownerId: uid }, order: { createdAt: 'DESC' }, skip: (page - 1) * limit, take: limit });
  }

  async get(uid: string, id: string) {
    const order = await this.orders.findOne({ where: { id, ownerId: uid } });
    if (!order) throw new NotFoundException();
    const items = await this.items.find({ where: { orderId: id, ownerId: uid } });
    return { ...order, items };
  }

  async create(uid: string, dto: CreateOrderDto, checkout?: CheckoutPaymentDetails) {
    if (!dto.lines.length) throw new BadRequestException('Order has no lines');
    const result = await this.ds.transaction(async (tx) => {
      const productRepo = tx.getRepository(PosProduct);
      const orderRepo = tx.getRepository(PosOrder);
      const itemRepo = tx.getRepository(PosOrderItem);

      if (dto.liveCommentId) {
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`live-order:${dto.liveCommentId}`]);
        const existing = await orderRepo.findOneBy({ ownerId: uid, liveCommentId: dto.liveCommentId });
        if (existing) {
          if (checkout && existing.checkoutPaymentState && existing.customerPhone === dto.customerPhone) {
            const items = await itemRepo.findBy({ ownerId: uid, orderId: existing.id });
            return { ...existing, items, discount: null, receipt: null, pickTicket: null, receivable: null, journal: [] };
          }
          throw new BadRequestException('This reservation already has an order');
        }
      }

      if (checkout?.storefrontRequestHash) {
        // The public browser may lose the response after the checkout is
        // committed. Serialize equal references before touching stock.
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`storefront-order:${uid}:${dto.orderNumber}`]);
        const existing = await orderRepo.findOneBy({ ownerId: uid, orderNumber: dto.orderNumber });
        if (existing) {
          if (existing.checkoutPaymentState &&
              existing.checkoutPaymentDetails?.storefrontRequestHash === checkout.storefrontRequestHash) {
            const items = await itemRepo.findBy({ ownerId: uid, orderId: existing.id });
            return { ...existing, items, discount: null, receipt: null, pickTicket: null, receivable: null, journal: [] };
          }
          throw new ConflictException('This order reference is already linked to a different checkout.');
        }
      }

      if (checkout?.rewardCustomerId) {
        const claim = await tx.getRepository(LoyaltyCustomer).createQueryBuilder().update()
          .set({ freeJerseyCredits: () => '"freeJerseyCredits" - 1' })
          .where('id = :id AND "ownerId" = :uid AND "freeJerseyCredits" > 0', { id: checkout.rewardCustomerId, uid })
          .execute();
        if (!claim.affected) throw new BadRequestException('No free-jersey reward is available');
      }

      let subtotal = 0;
      const itemsToInsert: PosOrderItem[] = [];
      const pickLines: { sku: string; name: string; quantity: number }[] = [];

      // Sum of per-line manager-negotiated discounts. Tracked separately
      // from the order-level discountAmount so backend has the per-line
      // attribution downstream reports (commission, loyalty, margin) need.
      // Kept in catalog-price terms so subtotal stays = sum(catalog*qty)
      // and the order-level discount cleanly equals negotiated + coupon.
      let negotiatedDiscount = 0;

      for (const line of dto.lines) {
        const product = await productRepo.findOne({ where: { id: line.productId, ownerId: uid } });
        if (!product) throw new NotFoundException(`Product ${line.productId} not found`);
        if (checkout && (!product.active || product.currency !== 'TZS')) {
          throw new BadRequestException('Mobile money requires an active product priced in TZS.');
        }
        // TypeORM returns decimal columns as strings — parse before use.
        const productPrice = parseFloat(product.price as unknown as string);

        // Per-line negotiated price: must be ≥ 0 and never above catalog
        // price (a "negotiated" price higher than catalog would be a
        // markup masquerading as a discount — reject so commission /
        // margin calculations stay honest).
        if (line.negotiatedPrice !== undefined && line.negotiatedPrice !== null) {
          const np = Number(line.negotiatedPrice);
          if (!Number.isFinite(np) || np < 0) {
            throw new BadRequestException(`Invalid negotiatedPrice on ${product.name}`);
          }
          if (np > productPrice + 1e-6) {
            throw new BadRequestException(
              `negotiatedPrice ${np} exceeds catalog price ${productPrice} for ${product.name}`,
            );
          }
          const lineDiscount = parseFloat(((productPrice - np) * line.quantity).toFixed(4));
          if (lineDiscount > 0) negotiatedDiscount = parseFloat((negotiatedDiscount + lineDiscount).toFixed(4));
        }

        // Atomic stock decrement: UPDATE … SET stock = stock - :qty WHERE id
        // = :id AND ownerId = :uid AND stock >= :qty. If no rows are
        // affected we know either the product moved out of this owner or
        // another concurrent order beat us to the last units; either way
        // it's an oversell, not a silent success.
        const decrement = await productRepo
          .createQueryBuilder()
          .update(PosProduct)
          .set({ stock: () => `stock - ${line.quantity}` })
          // Units allotted to the online continuity layer have to stay on the
          // shelf: the cloud may already have promised them and may not be
          // reachable to ask. Enforced inside this UPDATE rather than by
          // reading the allowance first, so a till sale and an online checkout
          // cannot both pass a check and both commit the same unit.
          .where(
            `id = :id AND "ownerId" = :uid AND stock - :qty >= ${CLOUD_COMMITTED_FOR_PRODUCT_SQL}`,
            { id: product.id, uid, qty: line.quantity },
          )
          .execute();
        if (decrement.affected === 0) {
          // Either another order took the last units, the product moved owner,
          // or what remains is spoken for online. Report the last case plainly
          // so a till operator is not left arguing with a stock figure that
          // looks sufficient.
          const committed = await productRepo.manager
            .getRepository(ProductSnippet)
            .createQueryBuilder('s')
            .select('COALESCE(SUM(s."remainingQty"), 0)', 'qty')
            .where('s."productId" = :id', { id: product.id })
            .getRawOne<{ qty: string }>();
          const reserved = Number(committed?.qty ?? 0);
          throw new BadRequestException(
            reserved > 0
              ? `Insufficient stock for ${product.name}: ${reserved} unit(s) are allotted to online booking.`
              : `Insufficient stock for ${product.name}`,
          );
        }

        // lineTotal stays = catalog price × qty so subtotal is gross of
        // negotiated discount; the discount is recognised in the
        // order-level discountAmount below (and per-item via the
        // stored negotiatedPrice column).
        const lineTotal = parseFloat((productPrice * line.quantity).toFixed(4));
        subtotal = parseFloat((subtotal + lineTotal).toFixed(4));
        itemsToInsert.push(
          itemRepo.create({
            ownerId: uid,
            productId: product.id,
            productName: product.name,
            unitPrice: product.price,
            quantity: line.quantity,
            unit: product.unit || 'piece',
            lineTotal,
            negotiatedPrice: line.negotiatedPrice ?? null,
          }),
        );
        pickLines.push({ sku: product.sku, name: product.name, quantity: line.quantity });
      }

      const tax = dto.taxAmount ?? 0;

      const discountResult = await this.discountEngine.apply(uid, {
        subtotal,
        customerScope: dto.customerScope,
        couponCode: dto.couponCode,
        approvedBy: dto.approvedBy,
      });
      if (discountResult.requiresApproval) {
        throw new ForbiddenException(
          'Discount exceeds approval threshold; manager approval required (set approvedBy)',
        );
      }
      // Manager-negotiated per-line discounts stack ON TOP of any
      // coupon/rule discount the engine applied. When neither the engine
      // nor coupon fired, honour the legacy aggregate dto.discountAmount
      // BUT pick whichever is larger between it and the computed
      // per-line discount so the receipt total can never be wrong.
      const couponOrRuleDiscount =
        discountResult.discountAmount > 0 || dto.couponCode
          ? discountResult.discountAmount
          : 0;
      const manualOverride = couponOrRuleDiscount > 0 ? 0 : (dto.discountAmount ?? 0);
      const rawDiscount =
        couponOrRuleDiscount + negotiatedDiscount + Math.max(0, manualOverride - negotiatedDiscount);
      // Route a large manual/negotiated discount through manager approval…
      const effectiveDiscountPercent = subtotal > 0 ? (rawDiscount / subtotal) * 100 : 0;
      if (effectiveDiscountPercent > 20 && !dto.approvedBy) {
        throw new ForbiddenException(
          'Discount exceeds approval threshold; manager approval required (set approvedBy)',
        );
      }
      // …and clamp it to the billable amount so the order total can NEVER go
      // negative (an unbounded discountAmount would post negative revenue).
      const discount = parseFloat(Math.min(rawDiscount, subtotal + tax).toFixed(4));

      const total = parseFloat(Math.max(0, subtotal + tax - discount).toFixed(4));
      if (checkout && (!Number.isInteger(total) || total < 100 || total > 100_000_000)) {
        throw new BadRequestException('Mobile-money totals must be 100 to 100,000,000 whole TZS.');
      }
      const paymentMethod = dto.paymentMethod ?? 'CASH';
      const isBnpl = paymentMethod === 'BNPL';

      const order = await orderRepo.save(
        orderRepo.create({
          ownerId: uid,
          orderNumber: dto.orderNumber,
          subtotal,
          taxAmount: tax,
          discountAmount: discount,
          total,
          paymentMethod,
          customerName: dto.customerName ?? null,
          customerPhone: dto.customerPhone ?? null,
          fulfillmentMethod: dto.fulfillmentMethod ?? null,
          fulfillmentLocation: dto.fulfillmentLocation?.trim() || null,
          salesChannel: dto.salesChannel ?? 'pos',
          liveSessionId: dto.liveSessionId ?? null,
          liveCommentId: dto.liveCommentId ?? null,
          attributionCode: dto.attributionCode ?? '',
          isBnpl,
          status: checkout ? 'PENDING' : 'COMPLETED',
          checkoutPaymentState: checkout ? 'PENDING' : null,
          checkoutPaymentDetails: checkout ? { ...checkout, couponId: discountResult.appliedCouponId } : null,
        }),
      );

      for (const item of itemsToInsert) item.orderId = order.id;
      await itemRepo.save(itemsToInsert);

      if (discountResult.appliedCouponId) {
        await this.discountEngine.consumeCoupon(tx, discountResult.appliedCouponId);
      }

      if (checkout) {
        if (dto.liveCommentId) {
          await tx.getRepository(LiveComment).update({ id: dto.liveCommentId, ownerId: uid }, {
            orderId: order.id, buyerContact: order.customerPhone || '', status: 'MATCHED',
          });
        }
        return { ...order, items: itemsToInsert, discount: discountResult, receipt: null, pickTicket: null, receivable: null, journal: [] };
      }

      let receivable: unknown = null;
      let bnplSchedule: Array<{ amountDue: number; dueDate: Date }> | undefined;
      if (isBnpl) {
        const approval = await this.credit.approveAndReserveInTransaction(tx, uid, {
          customerPhone: dto.customerPhone ?? '',
          customerName: dto.customerName ?? null,
          amount: total,
          installmentMonths: dto.installmentMonths,
          orderId: order.id,
          currency: order.currency,
        });
        order.receivableId = approval.receivable.id;
        await orderRepo.save(order);
        receivable = approval.receivable;
        bnplSchedule = approval.schedule;
      }

      const pickTicket = await this.pickTickets.createInTransaction(tx, uid, {
        ticketNumber: `PT-${order.orderNumber}`,
        orderId: order.id,
        customerName: order.customerName,
        lines: pickLines,
      });

      // Auto-post the journal entry. Cash sales debit Cash; BNPL sales
      // debit Accounts Receivable. Failing here rolls back the whole sale
      // so the books are never left in a half-written state.
      const journal = await this.journal.postPosSaleInTransaction(tx, uid, order, itemsToInsert, { isBnpl });

      const setup = await tx.getRepository(UserOnboarding).findOne({ where: { ownerId: uid }, select: { guidedSetup: true } });
      const receipt = this.receipts.format(order, itemsToInsert, {
        schedule: bnplSchedule,
        documentName: setup?.guidedSetup?.documentName,
      });

      return {
        ...order,
        items: itemsToInsert,
        receipt,
        pickTicket,
        discount: discountResult,
        receivable,
        journal,
      };
    });

    // Broadcast to the KDS (TV display + mobile prepare screen). Done
    // AFTER the transaction commits so a rollback never fires a
    // phantom "new order" event.
    try {
      if (!checkout) this.gateway.emitOrder(uid, result as PosOrder, result.items, 'created');
    } catch (err) {
      // Never let a socket failure poison a real sale.
      // (gateway logs its own errors; we just swallow here.)
      void err;
    }

    return result;
  }

  /** Apply only a server-verified result. All paid-sale effects share the order row lock. */
  async applyCheckoutPayment(orderId: string, payment: PalmPesaCheckoutPayment) {
    const completed = await this.ds.transaction(async (tx) => {
      const orders = tx.getRepository(PosOrder);
      const order = await orders.findOne({ where: { id: orderId }, lock: { mode: 'pessimistic_write' } });
      const details = order?.checkoutPaymentDetails;
      if (!order || !details || !['PENDING', 'EXPIRED'].includes(order.checkoutPaymentState || '')) return;
      if (payment.transaction_id !== `SOCIAL-${order.id}` || !/^[a-zA-Z0-9_-]{1,191}$/.test(payment.order_id) ||
        (details.providerOrderId && details.providerOrderId !== payment.order_id) ||
        payment.currency !== order.currency || payment.amount !== Number(order.total)) {
        throw new BadRequestException('PalmPesa payment did not match the checkout order.');
      }
      order.checkoutPaymentDetails = { ...details, providerOrderId: payment.order_id, providerReference: payment.reference };
      const items = await tx.getRepository(PosOrderItem).find({ where: { orderId, ownerId: order.ownerId } });
      const comment = order.liveCommentId ? { id: order.liveCommentId, ownerId: order.ownerId } : null;

      if (order.checkoutPaymentState === 'EXPIRED') {
        if (payment.status === 'COMPLETED') {
          order.checkoutPaymentState = 'REVIEW';
          order.checkoutPaidAt = new Date();
          await orders.save(order);
        }
        return;
      }

      if (['CANCELLED', 'REJECTED', 'INITIATION_FAILED', 'EXPIRED'].includes(payment.status)) {
        for (const item of items) {
          await tx.getRepository(PosProduct).increment({ id: item.productId, ownerId: order.ownerId }, 'stock', item.quantity);
        }
        if (details.couponId) await tx.getRepository(Coupon).decrement({ id: details.couponId, ownerId: order.ownerId }, 'usageCount', 1);
        if (details.rewardCustomerId) await tx.getRepository(LoyaltyCustomer).increment({ id: details.rewardCustomerId, ownerId: order.ownerId }, 'freeJerseyCredits', 1);
        if (comment) await tx.getRepository(LiveComment).update(comment, { status: 'FAILED', note: 'Mobile-money payment did not complete' });
        order.status = 'CANCELLED';
        order.checkoutPaymentState = payment.status === 'EXPIRED' ? 'EXPIRED' : 'FAILED';
        await orders.save(order);
        return;
      }
      if (payment.status !== 'COMPLETED') {
        await orders.save(order);
        return;
      }

      order.status = 'COMPLETED';
      order.checkoutPaymentState = 'PAID';
      order.checkoutPaidAt = new Date();
      await orders.save(order);
      const products = tx.getRepository(PosProduct);
      const pickLines: Array<{ sku: string; name: string; quantity: number }> = [];
      for (const item of items) {
        const product = await products.findOneOrFail({ where: { id: item.productId, ownerId: order.ownerId } });
        pickLines.push({ sku: product.sku, name: item.productName, quantity: item.quantity });
      }
      await this.pickTickets.createInTransaction(tx, order.ownerId, {
        ticketNumber: `PT-${order.orderNumber}`, orderId, customerName: order.customerName, lines: pickLines,
      });
      await this.journal.postPosSaleInTransaction(tx, order.ownerId, order, items, { isBnpl: false });

      if (comment && order.liveSessionId) {
        const comments = tx.getRepository(LiveComment);
        const reservation = await comments.findOneBy(comment);
        const quantity = items.filter(item => item.productId === reservation?.matchedProductId)
          .reduce((total, item) => total + Number(item.quantity), 0);
        await comments.update(comment, { status: 'CONVERTED', qty: quantity || reservation?.qty || 1 });
        if (reservation?.matchedProductId && quantity) {
          await tx.getRepository(LivePin).increment({ ownerId: order.ownerId, sessionId: order.liveSessionId, productId: reservation.matchedProductId }, 'soldQty', quantity);
        }
        const sessions = tx.getRepository(LiveSession);
        await sessions.increment({ id: order.liveSessionId, ownerId: order.ownerId }, 'totalSales', Number(order.total));
        await sessions.increment({ id: order.liveSessionId, ownerId: order.ownerId }, 'orderCount', 1);
      }
      if (details.loyaltyCustomerId) await this.creditSettledStorePurchase(tx, order, details.loyaltyCustomerId);
      return { order, items };
    });
    if (completed) {
      try { this.gateway.emitOrder(completed.order.ownerId, completed.order, completed.items, 'created'); }
      catch { /* The paid order is already committed and available to the fulfillment queue. */ }
    }
  }

  private async creditSettledStorePurchase(tx: EntityManager, order: PosOrder, customerId: string) {
    const customers = tx.getRepository(LoyaltyCustomer);
    const customer = await customers.findOne({ where: { id: customerId, ownerId: order.ownerId }, lock: { mode: 'pessimistic_write' } });
    if (!customer) return;
    const earned = Math.max(0, Math.floor(Number(order.total) / 1000));
    customer.visits += 1;
    customer.purchaseCount += 1;
    customer.lastOrderId = order.id;
    customer.points += earned;
    if (!customer.freeJerseyAwarded) {
      customer.freeJerseyAwarded = true;
      customer.freeJerseyCredits += 1;
    }
    if (order.fulfillmentMethod === 'DELIVERY' && order.fulfillmentLocation) customer.address = order.fulfillmentLocation;
    await customers.save(customer);
    if (earned > 0) await tx.getRepository(LoyaltyPointsEntry).save({
      ownerId: order.ownerId, customer: customer.name, type: 'Earned', points: earned,
      description: `Purchase ${order.orderNumber}`, date: new Date().toISOString().slice(0, 10),
    });
  }

  async update(uid: string, id: string, dto: UpdateOrderDto) {
    return this.ds.transaction(async tx => {
      const orders = tx.getRepository(PosOrder);
      const order = await orders.findOne({ where: { id, ownerId: uid }, lock: { mode: 'pessimistic_write' } });
      if (!order) throw new NotFoundException();
      if (order.checkoutPaymentState) throw new BadRequestException('Mobile-money orders are updated by settlement verification.');

      if (dto.status === 'CANCELLED' && order.status !== 'CANCELLED') {
        const products = tx.getRepository(PosProduct);
        const items = await tx.getRepository(PosOrderItem).find({
          where: { orderId: id, ownerId: uid }, order: { productId: 'ASC' },
        });
        for (const item of items) {
          await products.increment({ id: item.productId, ownerId: uid }, 'stock', Number(item.quantity));
        }
      }
      return orders.save(Object.assign(order, dto));
    });
  }

  // ── Fulfillment workflow (Kitchen Display System) ───────────────────────

  /** Active orders for the TV display + mobile prepare screen. Excludes
   *  COLLECTED so the TV doesn't grow forever; COLLECTED orders fall off
   *  the screen on their next status broadcast. */
  async listForKds(uid: string): Promise<Array<PosOrder & { items: PosOrderItem[] }>> {
    const orders = await this.orders.find({
      where: [
        { ownerId: uid, status: 'COMPLETED', fulfillmentStatus: Not('COLLECTED'), checkoutPaymentState: IsNull() },
        { ownerId: uid, status: 'COMPLETED', fulfillmentStatus: Not('COLLECTED'), checkoutPaymentState: 'PAID' },
      ],
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    if (orders.length === 0) return [];
    const items = await this.items.find({ where: { ownerId: uid, orderId: In(orders.map(order => order.id)) } });
    const byOrder = new Map<string, PosOrderItem[]>();
    for (const item of items) {
      const lines = byOrder.get(item.orderId) ?? [];
      lines.push(item);
      byOrder.set(item.orderId, lines);
    }
    return orders.map(order => Object.assign(order, { items: byOrder.get(order.id) ?? [] }));
  }

  async listKdsTickets(uid: string) {
    const orders = await this.listForKds(uid);
    const ids = [...new Set(orders.flatMap(order => order.items.map(item => item.productId)))];
    const products = ids.length ? await this.ds.getRepository(PosProduct).find({
      where: { ownerId: uid, id: In(ids) },
      select: ['id', 'sku', 'shelf', 'customData', 'jerseyDetails', 'variants'],
    }) : [];
    const catalog = new Map(products.map(product => [product.id, product]));
    return orders.map(order => ({
      id: order.id,
      orderNumber: order.orderNumber,
      createdAt: order.createdAt,
      preparingAt: order.preparingAt,
      readyAt: order.readyAt,
      fulfillmentStatus: order.fulfillmentStatus,
      fulfillmentMethod: order.fulfillmentMethod,
      items: order.items.map(item => {
        const product = catalog.get(item.productId);
        // POS order lines store the product ID, so a parent with variants
        // cannot identify the size or color that was actually sold.
        const variantUnspecified = !!product?.variants?.length;
        const color = variantUnspecified ? undefined : product?.customData?.color ?? product?.customData?.colour;
        const size = variantUnspecified ? undefined : product?.jerseyDetails?.size ?? product?.customData?.size;
        return {
          id: item.id,
          productName: item.productName,
          quantity: item.quantity,
          unit: item.unit,
          sku: product?.sku,
          variantUnspecified,
          shelf: item.shelf ?? product?.shelf,
          color: typeof color === 'string' ? color : undefined,
          size: typeof size === 'string' ? size : undefined,
        };
      }),
    }));
  }

  /** State-machine transitions. Idempotent (option (a) from the design
   *  conversation): if the order is already in the target state or a
   *  later one, return the current state silently — staff can tap the
   *  same button twice without an error toast, and concurrent taps from
   *  two phones both succeed cleanly. */
  markPreparing(uid: string, id: string) {
    return this.transitionFulfillment(uid, id, 'PREPARING');
  }
  markReady(uid: string, id: string) {
    return this.transitionFulfillment(uid, id, 'READY');
  }
  markCollected(uid: string, id: string) {
    return this.transitionFulfillment(uid, id, 'COLLECTED');
  }

  private async transitionFulfillment(
    uid: string,
    id: string,
    target: PosOrder['fulfillmentStatus'],
  ): Promise<PosOrder & { items: PosOrderItem[] }> {
    const result = await this.ds.transaction(async tx => {
      const orders = tx.getRepository(PosOrder);
      const order = await orders.findOne({ where: { id, ownerId: uid }, lock: { mode: 'pessimistic_write' } });
      if (!order) throw new NotFoundException();
      if (order.status !== 'COMPLETED' || (order.checkoutPaymentState && order.checkoutPaymentState !== 'PAID')) {
        throw new BadRequestException('Only completed sales can be fulfilled.');
      }

      const items = await tx.getRepository(PosOrderItem).find({ where: { orderId: id, ownerId: uid } });
      const previous = order.fulfillmentStatus;
      const rank: Record<PosOrder['fulfillmentStatus'], number> = {
        NEW: 0, PREPARING: 1, READY: 2, COLLECTED: 3,
      };
      if (rank[previous] >= rank[target]) return { order, items, previous, changed: false };

      order.fulfillmentStatus = target;
      if (target === 'PREPARING') order.preparingAt ??= new Date();
      if (target === 'READY') order.readyAt ??= new Date();
      if (target === 'COLLECTED') order.collectedAt ??= new Date();
      await orders.save(order);
      return { order, items, previous, changed: true };
    });
    if (result.changed) {
      try {
        this.gateway.emitOrder(uid, result.order, result.items, 'status', result.previous);
      } catch { /* Clients refresh their queue if the live event is missed. */ }
    }
    return Object.assign(result.order, { items: result.items });
  }
}
