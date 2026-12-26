import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import {
  createHmac,
  createHash,
  randomBytes,
  randomInt,
  scryptSync,
  timingSafeEqual,
} from 'crypto';
import { Property, PropertyUnit, RentCharge, RentPayment, Tenant } from './property.entity';
import {
  PropertyCollectionPartner,
  PropertyPaymentOrder,
  PropertyPaymentRedemption,
} from './property-payment-order.entity';
import {
  CancelPropertyPaymentOrderDto,
  CreateCollectionPartnerDto,
  CreatePropertyPaymentOrderDto,
  PartnerLoginDto,
  RegisterCollectionPartnerDto,
  RedeemLegacyPropertyTokenDto,
  RedeemPropertyPaymentOrderDto,
} from './dto/property-payment-order.dto';
import { PosysService } from './posys.service';
import { User } from '../users/user.entity';
import { isUUID } from 'class-validator';
import { PropertyScannerPairing } from './property-scanner.entity';
import { InboundPayment, SmsDevice } from '../mobile-money/mobile-money.entity';

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const NETWORK_PARTNER_OWNER = '00000000-0000-0000-0000-000000000000';
const NETWORK_PARTNER_PREFIX = 'NET-';
const VERIFIED_CHANNELS = ['BANK', 'MOBILE_MONEY'];
const scannerHash = (secret: string) => createHash('sha256').update(secret).digest('hex');

export function assertPropertySettlement(
  payment: InboundPayment | null,
  order: Pick<PropertyPaymentOrder, 'code' | 'currency'>,
  amount: number,
  channel: string,
): asserts payment is InboundPayment {
  if (!payment || !payment.deviceId || payment.transactionId.startsWith('SMS-')
    || payment.direction !== 'RECEIVED' || payment.status !== 'RECEIVED') {
    throw new BadRequestException('No confirmed inbound payment matches this transaction reference');
  }
  if (payment.consumedBy || payment.consumedRef) {
    throw new ConflictException('This transaction has already been allocated');
  }
  const providers = channel === 'BANK' ? ['NBC', 'CRDB', 'BANK'] : ['MPESA'];
  if (!providers.includes(payment.provider) || payment.currency !== order.currency || Number(payment.amount) !== amount) {
    throw new BadRequestException('Inbound payment channel, currency or amount does not match');
  }
  if (payment.reference.trim().toUpperCase() !== order.code) {
    throw new BadRequestException('The inbound payment must include this property payment code as its reference');
  }
}

interface PartnerSession {
  partnerId: string;
  ownerId: string;
  type: 'BANK' | 'AGENT';
  exp: number;
}

function code(length = 10): string {
  return Array.from({ length }, () => CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)]).join('');
}

function hashPin(pin: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(pin, salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPin(pin: string, stored: string): boolean {
  const [salt, expectedHex] = stored.split(':');
  if (!salt || !expectedHex) return false;
  const actual = scryptSync(pin, salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function monthStart(period?: string): Date {
  if (period && /^\d{4}-\d{2}$/.test(period)) {
    const [year, month] = period.split('-').map(Number);
    return new Date(year, month - 1, 1);
  }
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

@Injectable()
export class PropertyPaymentOrderService {
  private readonly sessionSecret: string;

  constructor(
    @InjectRepository(PropertyPaymentOrder)
    private readonly orders: Repository<PropertyPaymentOrder>,
    @InjectRepository(PropertyCollectionPartner)
    private readonly partners: Repository<PropertyCollectionPartner>,
    @InjectRepository(PropertyPaymentRedemption)
    private readonly redemptions: Repository<PropertyPaymentRedemption>,
    @InjectRepository(Tenant)
    private readonly tenants: Repository<Tenant>,
    @InjectRepository(PropertyUnit)
    private readonly units: Repository<PropertyUnit>,
    @InjectRepository(Property)
    private readonly properties: Repository<Property>,
    @InjectRepository(RentCharge)
    private readonly charges: Repository<RentCharge>,
    private readonly dataSource: DataSource,
    private readonly posys: PosysService,
    config: ConfigService,
  ) {
    this.sessionSecret = config.get<string>('PROPERTY_COLLECTION_SESSION_SECRET')
      || config.get<string>('JWT_SECRET')
      || 'kobeos-local-property-collection-secret';
  }

  private signSession(payload: PartnerSession): string {
    const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signature = createHmac('sha256', this.sessionSecret).update(encoded).digest('base64url');
    return `${encoded}.${signature}`;
  }

  private parseSession(token: string): PartnerSession {
    const [encoded, signature] = token.split('.');
    if (!encoded || !signature) throw new UnauthorizedException('Collection partner session is required');
    const expected = createHmac('sha256', this.sessionSecret).update(encoded).digest('base64url');
    const actualBuffer = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expected);
    if (actualBuffer.length !== expectedBuffer.length || !timingSafeEqual(actualBuffer, expectedBuffer)) {
      throw new UnauthorizedException('Invalid collection partner session');
    }
    let payload: PartnerSession;
    try { payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as PartnerSession; }
    catch { throw new UnauthorizedException('Invalid collection partner session'); }
    if (!payload.exp || payload.exp < Date.now()) throw new UnauthorizedException('Collection partner session has expired');
    return payload;
  }

  private async partnerFromSession(sessionToken: string) {
    const session = this.parseSession(sessionToken);
    const partner = await this.partners.findOne({
      where: { id: session.partnerId, ownerId: session.ownerId, status: 'ACTIVE' },
    });
    if (!partner) throw new UnauthorizedException('Collection partner is inactive');
    return { session, partner };
  }

  async createPartner(ownerId: string, dto: CreateCollectionPartnerDto) {
    const partnerCode = dto.partnerCode.trim().toUpperCase();
    if (partnerCode.startsWith(NETWORK_PARTNER_PREFIX) && ownerId !== NETWORK_PARTNER_OWNER) {
      throw new BadRequestException('This partner code prefix is reserved');
    }
    if (dto.pin.length < 4) throw new BadRequestException('Partner PIN must be at least 4 characters');
    const duplicate = await this.partners.findOne({ where: { ownerId, partnerCode } });
    if (duplicate) throw new ConflictException(`Partner code ${partnerCode} already exists`);
    const partner = await this.partners.save(this.partners.create({
      ownerId,
      name: dto.name.trim(),
      type: dto.type,
      partnerCode,
      pinHash: hashPin(dto.pin),
      commissionPct: dto.commissionPct ?? 0,
      status: 'ACTIVE',
      phone: dto.phone?.trim() ?? '',
      branch: dto.branch?.trim() ?? '',
    }));
    const { pinHash: _secret, ...safe } = partner;
    return safe;
  }

  async registerPartner(dto: RegisterCollectionPartnerDto) {
    const partnerCode = NETWORK_PARTNER_PREFIX + code(20);
    if (await this.partners.existsBy({ partnerCode })) {
      throw new ConflictException('Could not allocate a partner code. Please retry.');
    }
    return this.createPartner(NETWORK_PARTNER_OWNER, { ...dto, partnerCode });
  }

  async createScannerPairing(sessionToken: string) {
    const { partner } = await this.partnerFromSession(sessionToken);
    const invite = randomBytes(32).toString('hex');
    const repo = this.dataSource.getRepository(PropertyScannerPairing);
    const pairing = await repo.save(repo.create({
      partnerId: partner.id, credentialHash: scannerHash(invite),
      inviteExpiresAt: new Date(Date.now() + 5 * 60_000),
    }));
    return { id: pairing.id, invite };
  }

  async claimScannerPairing(invite: string) {
    const credential = randomBytes(32).toString('hex');
    const result = await this.dataSource.getRepository(PropertyScannerPairing).createQueryBuilder()
      .update().set({ credentialHash: scannerHash(credential), inviteExpiresAt: null })
      .where('"credentialHash" = :hash AND "inviteExpiresAt" > now()', { hash: scannerHash(invite) })
      .execute();
    if (!result.affected) throw new UnauthorizedException('Pairing link has expired or already been used');
    return { credential };
  }

  async submitScannerCode(credential: string, code: string) {
    const result = await this.dataSource.getRepository(PropertyScannerPairing).createQueryBuilder()
      .update().set({ scanCode: code, scanExpiresAt: new Date(Date.now() + 60_000) })
      .where('"credentialHash" = :hash AND "inviteExpiresAt" IS NULL', { hash: scannerHash(credential) })
      .andWhere('("scanExpiresAt" IS NULL OR "scanExpiresAt" <= now())')
      .execute();
    if (!result.affected) throw new ConflictException('Pairing unavailable or the previous scan is still waiting');
    return { sent: true };
  }

  async pollScannerPairing(sessionToken: string, id: string) {
    const { partner } = await this.partnerFromSession(sessionToken);
    return this.dataSource.transaction(async manager => {
      const repo = manager.getRepository(PropertyScannerPairing);
      const pairing = await repo.findOne({ where: { id, partnerId: partner.id }, lock: { mode: 'pessimistic_write' } });
      if (!pairing) throw new NotFoundException('Scanner pairing not found');
      const paired = pairing.inviteExpiresAt === null;
      const expired = !paired && pairing.inviteExpiresAt!.getTime() <= Date.now();
      const code = pairing.scanExpiresAt && pairing.scanExpiresAt.getTime() > Date.now() ? pairing.scanCode : '';
      if (pairing.scanCode) await repo.update(pairing.id, { scanCode: '', scanExpiresAt: null });
      return { paired, expired, code };
    });
  }

  async removeScannerPairing(sessionToken: string, id: string) {
    const { partner } = await this.partnerFromSession(sessionToken);
    await this.dataSource.getRepository(PropertyScannerPairing).delete({ id, partnerId: partner.id });
    return { removed: true };
  }

  async listPartners(ownerId: string) {
    const rows = await this.partners.find({ where: { ownerId }, order: { createdAt: 'DESC' } });
    return rows.map(({ pinHash: _secret, ...partner }) => partner);
  }

  async cloudIdentitySession(userId: string) {
    if (!isUUID(userId) || !await this.dataSource.getRepository(User).existsBy({ id: userId })) {
      throw new UnauthorizedException('KobeOS account required');
    }
    return this.identitySession(`account:${userId}`);
  }

  async identitySession(verifiedIdentity: string) {
    const identity = createHmac('sha256', this.sessionSecret).update(verifiedIdentity).digest('hex');
    await this.dataSource.transaction(async manager => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [identity]);
      const repo = manager.getRepository(PropertyCollectionPartner);
      if (await repo.existsBy({ signinIdentity: identity })) return;
      await repo.save(repo.create({
        signinIdentity: identity, ownerId: NETWORK_PARTNER_OWNER,
        partnerCode: NETWORK_PARTNER_PREFIX + code(20), name: 'Cashier',
        type: 'AGENT', pinHash: hashPin(randomBytes(32).toString('hex')),
      }));
    });
    const partner = await this.partners.findOneBy({ signinIdentity: identity, status: 'ACTIVE' });
    if (!partner) throw new UnauthorizedException('Cashier account is unavailable');
    return this.issuePartnerSession(partner);
  }

  async login(dto: PartnerLoginDto) {
    const partnerCode = dto.partnerCode.trim().toUpperCase();
    const partner = await this.partners.findOne({ where: { partnerCode, status: 'ACTIVE' } });
    if (!partner || !verifyPin(dto.pin, partner.pinHash)) {
      throw new UnauthorizedException('Invalid partner code or PIN');
    }
    return this.issuePartnerSession(partner);
  }

  private async issuePartnerSession(partner: PropertyCollectionPartner) {
    partner.lastLoginAt = new Date();
    await this.partners.save(partner);
    const expiresAt = Date.now() + SESSION_TTL_MS;
    return {
      sessionToken: this.signSession({
        partnerId: partner.id,
        ownerId: partner.ownerId,
        type: partner.type,
        exp: expiresAt,
      }),
      expiresAt: new Date(expiresAt).toISOString(),
      partner: {
        id: partner.id,
        name: partner.name,
        type: partner.type,
        partnerCode: partner.partnerCode,
        branch: partner.branch,
        commissionPct: partner.commissionPct,
      },
    };
  }

  async createOrder(ownerId: string, dto: CreatePropertyPaymentOrderDto) {
    const [tenant, unit, assignedPartner] = await Promise.all([
      this.tenants.findOne({ where: { ownerId, id: dto.tenantId } }),
      this.units.findOne({ where: { ownerId, id: dto.unitId } }),
      dto.assignedPartnerId
        ? this.partners.findOne({ where: { ownerId, id: dto.assignedPartnerId, status: 'ACTIVE' } })
        : Promise.resolve(null),
    ]);
    if (!tenant) throw new NotFoundException('Tenant not found');
    if (!unit) throw new NotFoundException('Unit not found');
    if (tenant.unitId && tenant.unitId !== unit.id) throw new BadRequestException('Tenant is not assigned to this unit');
    if (dto.assignedPartnerId && !assignedPartner) throw new NotFoundException('Collection partner not found');

    let charge: RentCharge | null = null;
    let maximum = Number(dto.expectedAmount);
    if (dto.chargeId) {
      charge = await this.charges.findOne({ where: { ownerId, id: dto.chargeId } });
      if (!charge) throw new NotFoundException('Rent charge not found');
      if (charge.tenantId !== tenant.id || charge.unitId !== unit.id) {
        throw new BadRequestException('Charge does not belong to this tenant and unit');
      }
      if (charge.status === 'paid' || charge.status === 'waived') {
        throw new BadRequestException('This rent charge is not unpaid');
      }
      maximum = Math.max(0, Number(charge.amount) - Number(charge.amountPaid));
      if (Number(dto.expectedAmount) > maximum) {
        throw new BadRequestException(`Expected amount exceeds the unpaid charge balance of ${maximum}`);
      }
      const duplicate = await this.orders.findOne({
        where: { ownerId, chargeId: charge.id, status: In(['ACTIVE', 'PARTIALLY_PAID']) },
      });
      if (duplicate) throw new ConflictException(`Active payment order ${duplicate.code} already exists for this charge`);
    }

    const expiresAt = new Date(dto.expiresAt);
    if (!Number.isFinite(expiresAt.getTime()) || expiresAt <= new Date()) {
      throw new BadRequestException('Expiry must be in the future');
    }

    for (let attempt = 0; attempt < 8; attempt += 1) {
      try {
        return await this.orders.save(this.orders.create({
          ownerId,
          code: `RNT${code(10)}`,
          publicToken: randomBytes(24).toString('hex'),
          tenantId: tenant.id,
          unitId: unit.id,
          chargeId: charge?.id ?? null,
          invoiceReference: dto.invoiceReference?.trim() || charge?.period || `RENT-${Date.now()}`,
          expectedAmount: Number(dto.expectedAmount),
          paidAmount: 0,
          currency: dto.currency || 'TZS',
          allowedVariance: Math.min(Number(dto.allowedVariance || 0), maximum),
          partialAllowed: Boolean(dto.partialAllowed),
          allowedChannels: [...new Set(dto.allowedChannels)],
          assignedPartnerId: assignedPartner?.id ?? null,
          status: 'ACTIVE',
          expiresAt,
        }));
      } catch (error) {
        if (attempt === 7) throw error;
      }
    }
    throw new BadRequestException('Could not generate a unique payment order');
  }

  async listOrders(ownerId: string, status?: PropertyPaymentOrder['status']) {
    const rows = await this.orders.find({
      where: status ? { ownerId, status } : { ownerId },
      order: { createdAt: 'DESC' },
      take: 1000,
    });
    const tenantIds = [...new Set(rows.map((row) => row.tenantId))];
    const unitIds = [...new Set(rows.map((row) => row.unitId))];
    const partnerIds = [...new Set(rows.map((row) => row.assignedPartnerId).filter(Boolean) as string[])];
    const [tenants, units, partners] = await Promise.all([
      tenantIds.length ? this.tenants.createQueryBuilder('tenant').where('tenant.id IN (:...ids)', { ids: tenantIds }).getMany() : ([] as Tenant[]),
      unitIds.length ? this.units.createQueryBuilder('unit').where('unit.id IN (:...ids)', { ids: unitIds }).getMany() : ([] as PropertyUnit[]),
      partnerIds.length ? this.partners.createQueryBuilder('partner').where('partner.id IN (:...ids)', { ids: partnerIds }).getMany() : ([] as PropertyCollectionPartner[]),
    ]);
    const tenantMap = new Map(tenants.map((row) => [row.id, row]));
    const unitMap = new Map(units.map((row) => [row.id, row]));
    const partnerMap = new Map(partners.map((row) => [row.id, row]));
    return rows.map((row) => ({
      ...row,
      remainingAmount: Math.max(0, Number(row.expectedAmount) - Number(row.paidAmount)),
      tenantName: tenantMap.get(row.tenantId)?.name || 'Tenant',
      unitNumber: unitMap.get(row.unitId)?.unitNumber || '',
      partnerName: row.assignedPartnerId ? partnerMap.get(row.assignedPartnerId)?.name || '' : 'Any authorised partner',
    }));
  }

  async cancelOrder(ownerId: string, id: string, dto: CancelPropertyPaymentOrderDto) {
    const order = await this.orders.findOne({ where: { ownerId, id } });
    if (!order) throw new NotFoundException('Payment order not found');
    if (order.status === 'PAID') throw new BadRequestException('A paid order cannot be cancelled');
    if (order.status === 'CANCELLED') return order;
    order.status = 'CANCELLED';
    order.cancelledAt = new Date();
    order.cancellationReason = dto.reason.trim();
    return this.orders.save(order);
  }

  async issueBalanceCode(ownerId: string, id: string) {
    return this.dataSource.transaction(async manager => {
      const repo = manager.getRepository(PropertyPaymentOrder);
      const order = await repo.findOne({ where: { ownerId, id }, lock: { mode: 'pessimistic_write' } });
      if (!order) throw new NotFoundException('Payment order not found');
      if (order.status !== 'PARTIALLY_PAID' || Number(order.paidAmount) >= Number(order.expectedAmount)) {
        throw new BadRequestException('This order is not waiting for a new balance code');
      }
      const remaining = Number((Number(order.expectedAmount) - Number(order.paidAmount)).toFixed(4));
      const successor = await repo.save(repo.create({
        ownerId, code: `RNT${code(10)}`, publicToken: randomBytes(24).toString('hex'),
        tenantId: order.tenantId, unitId: order.unitId, chargeId: order.chargeId,
        invoiceReference: order.invoiceReference, expectedAmount: remaining, paidAmount: 0,
        currency: order.currency, allowedVariance: 0, partialAllowed: order.partialAllowed,
        allowedChannels: order.allowedChannels, assignedPartnerId: order.assignedPartnerId,
        status: 'ACTIVE', expiresAt: new Date(Date.now() + 7 * 86_400_000),
      }));
      order.status = 'CANCELLED';
      order.cancelledAt = new Date();
      order.cancellationReason = `Replaced by balance code ${successor.code}`;
      await repo.save(order);
      return successor;
    });
  }

  async lookupForPartner(sessionToken: string, codeOrToken: string) {
    const { partner } = await this.partnerFromSession(sessionToken);
    const key = codeOrToken.trim().toUpperCase();
    const order = await this.orders.findOne({
      where: key.length > 16
        ? { publicToken: codeOrToken.trim() }
        : { code: key },
    });
    if (!order || (partner.ownerId !== NETWORK_PARTNER_OWNER && order.ownerId !== partner.ownerId)) {
      throw new NotFoundException('Payment order not found');
    }
    if (order.assignedPartnerId && order.assignedPartnerId !== partner.id) {
      throw new UnauthorizedException('This payment order is assigned to another collection partner');
    }
    const now = Date.now();
    const derivedStatus = (order.status === 'ACTIVE' || order.status === 'PARTIALLY_PAID') && order.expiresAt.getTime() < now
      ? 'EXPIRED'
      : order.status;
    const [tenant, unit] = await Promise.all([
      this.tenants.findOne({ where: { ownerId: order.ownerId, id: order.tenantId } }),
      this.units.findOne({ where: { ownerId: order.ownerId, id: order.unitId } }),
    ]);
    const property = unit?.propertyId
      ? await this.properties.findOne({ where: { ownerId: order.ownerId, id: unit.propertyId } })
      : null;
    return {
      code: order.code,
      publicToken: order.publicToken,
      status: derivedStatus,
      payer: {
        name: tenant?.name || 'Tenant',
        phone: partner.ownerId === NETWORK_PARTNER_OWNER ? '' : tenant?.phone || '',
      },
      property: {
        name: property?.name || '',
        unit: unit?.unitNumber || '',
        address: property?.address || '',
      },
      invoiceReference: order.invoiceReference,
      expectedAmount: Number(order.expectedAmount),
      paidAmount: Number(order.paidAmount),
      remainingAmount: Math.max(0, Number(order.expectedAmount) - Number(order.paidAmount)),
      currency: order.currency,
      partialAllowed: order.partialAllowed,
      allowedVariance: Number(order.allowedVariance),
      allowedChannels: partner.ownerId === NETWORK_PARTNER_OWNER
        ? order.allowedChannels.filter(channel => VERIFIED_CHANNELS.includes(channel))
        : order.allowedChannels,
      expiresAt: order.expiresAt,
      partner: { name: partner.name, type: partner.type, branch: partner.branch },
    };
  }

  async redeem(sessionToken: string, codeOrToken: string, dto: RedeemPropertyPaymentOrderDto) {
    const { partner } = await this.partnerFromSession(sessionToken);
    const amount = Number(dto.amountReceived);
    if (amount <= 0) throw new BadRequestException('Amount received must be positive');

    return this.dataSource.transaction(async (manager) => {
      const orderRepo = manager.getRepository(PropertyPaymentOrder);
      const redemptionRepo = manager.getRepository(PropertyPaymentRedemption);
      const order = await orderRepo.createQueryBuilder('order')
        .setLock('pessimistic_write')
        .where(codeOrToken.length > 16 ? 'order.publicToken = :key' : 'order.code = :key', {
          key: codeOrToken.length > 16 ? codeOrToken.trim() : codeOrToken.trim().toUpperCase(),
        })
        .getOne();
      if (!order || (partner.ownerId !== NETWORK_PARTNER_OWNER && order.ownerId !== partner.ownerId)) {
        throw new NotFoundException('Payment order not found');
      }
      if (order.assignedPartnerId && order.assignedPartnerId !== partner.id) {
        throw new UnauthorizedException('This payment order is assigned to another collection partner');
      }

      const existing = await redemptionRepo.findOne({
        where: { ownerId: order.ownerId, idempotencyKey: dto.idempotencyKey },
      });
      if (existing) {
        if (existing.orderId !== order.id || existing.partnerId !== partner.id) {
          throw new ConflictException('Idempotency key already used for another payment');
        }
        return this.receiptFor(manager, existing, order, partner);
      }

      if ((order.status === 'ACTIVE' || order.status === 'PARTIALLY_PAID') && order.expiresAt.getTime() < Date.now()) {
        order.status = 'EXPIRED';
        await orderRepo.save(order);
        throw new BadRequestException('Payment order has expired');
      }
      if (order.status === 'PARTIALLY_PAID') {
        throw new BadRequestException('Ask the property team for a new code for the remaining balance');
      }
      if (order.status !== 'ACTIVE') {
        throw new BadRequestException(`Payment order is ${order.status.toLowerCase()}`);
      }
      if (!order.allowedChannels.includes(dto.channel)) {
        throw new BadRequestException(`${dto.channel} is not allowed for this payment order`);
      }
      const requiresSettlement = VERIFIED_CHANNELS.includes(dto.channel);
      if (partner.ownerId === NETWORK_PARTNER_OWNER && !requiresSettlement) {
        throw new BadRequestException('Network partners can collect through a verified bank or mobile-money transaction');
      }

      const expected = Number(order.expectedAmount);
      const alreadyPaid = Number(order.paidAmount);
      const remaining = Math.max(0, expected - alreadyPaid);
      if (amount > remaining) throw new BadRequestException(`Overpayment is not allowed. Remaining amount is ${remaining}`);
      if (!order.partialAllowed && amount < Math.max(0, remaining - Number(order.allowedVariance))) {
        throw new BadRequestException(`Partial payment is not allowed. Collect ${remaining} ${order.currency}`);
      }

      const inboundRepo = manager.getRepository(InboundPayment);
      let inbound: InboundPayment | null = null;
      if (requiresSettlement) {
        const reference = dto.reference?.trim();
        if (!reference) throw new BadRequestException('Enter the bank or mobile-money transaction ID');
        inbound = await inboundRepo.findOne({
          where: { ownerId: order.ownerId, transactionId: reference.toUpperCase() },
          lock: { mode: 'pessimistic_write' },
        });
        assertPropertySettlement(inbound, order, amount, dto.channel);
        const device = await manager.getRepository(SmsDevice).existsBy({
          ownerId: order.ownerId,
          deviceId: inbound.deviceId,
          purpose: 'property',
        });
        if (!device) throw new BadRequestException('The payment was not received through the property payment inbox');
      }

      const nextPaid = alreadyPaid + amount;
      const remainingAfter = Math.max(0, expected - nextPaid);
      const fullyPaid = remainingAfter <= Number(order.allowedVariance);
      order.paidAmount = nextPaid;
      order.status = fullyPaid ? 'PAID' : 'PARTIALLY_PAID';
      if (fullyPaid) order.paidAt = new Date();
      await orderRepo.save(order);

      const commissionAmount = amount * Number(partner.commissionPct || 0) / 100;
      const redemption = await redemptionRepo.save(redemptionRepo.create({
        ownerId: order.ownerId,
        orderId: order.id,
        partnerId: partner.id,
        idempotencyKey: dto.idempotencyKey,
        amount,
        currency: order.currency,
        channel: dto.channel,
        reference: dto.reference?.trim() ?? '',
        commissionAmount,
        status: 'CONFIRMED',
        receivedAt: new Date(),
      }));
      if (inbound) {
        inbound.status = 'PROCESSED';
        inbound.consumedBy = 'property';
        inbound.consumedRef = redemption.id;
        await inboundRepo.save(inbound);
      }

      let charge: RentCharge | null = null;
      if (order.chargeId) {
        charge = await manager.getRepository(RentCharge).createQueryBuilder('charge')
          .setLock('pessimistic_write')
          .where('charge.ownerId = :ownerId AND charge.id = :id', { ownerId: order.ownerId, id: order.chargeId })
          .getOne();
        if (!charge) throw new NotFoundException('Linked rent charge not found');
        const chargePaid = Number(charge.amountPaid) + amount;
        if (charge.status === 'waived' || chargePaid > Number(charge.amount)) {
          throw new ConflictException('The linked rent charge no longer has enough outstanding balance');
        }
        charge.amountPaid = chargePaid;
        charge.status = Number(charge.amountPaid) >= Number(charge.amount) ? 'paid' : 'partial';
        await manager.getRepository(RentCharge).save(charge);
      }

      await manager.getRepository(RentPayment).save(manager.getRepository(RentPayment).create({
        ownerId: order.ownerId,
        chargeId: order.chargeId ?? null,
        tenantId: order.tenantId,
        unitId: order.unitId,
        amount,
        currency: order.currency,
        forMonth: monthStart(charge?.period),
        paidAt: new Date(),
        method: `TOKEN_${dto.channel}`,
        reference: `${order.code}:${redemption.id}`,
        notes: `Collected by ${partner.type.toLowerCase()} ${partner.name}`,
      }));

      return this.receiptFor(manager, redemption, order, partner);
    });
  }

  /**
   * Compatibility bridge for the original Property payment tokens. They are
   * still issued by PropEasy, so the cashier must be able to look them up and
   * redeem them without falling back to an unauthenticated public endpoint.
   */
  async lookupLegacyTokenForPartner(sessionToken: string, code: string) {
    const { partner } = await this.partnerFromSession(sessionToken);
    const token = await this.posys.lookupTokenForAgent(code.trim().toUpperCase(), partner.ownerId);
    return {
      ...token,
      partner: { name: partner.name, type: partner.type, branch: partner.branch },
    };
  }

  async redeemLegacyToken(sessionToken: string, code: string, dto: RedeemLegacyPropertyTokenDto) {
    const { partner } = await this.partnerFromSession(sessionToken);
    return this.posys.redeemToken(
      code.trim().toUpperCase(),
      {
        amountReceived: Number(dto.amountReceived),
        agentId: partner.id,
        idempotencyKey: dto.idempotencyKey,
        method: 'TOKEN_CASH',
        reference: dto.reference,
      },
      partner.ownerId,
    );
  }

  private async receiptFor(
    manager: EntityManager,
    redemption: PropertyPaymentRedemption,
    order: PropertyPaymentOrder,
    partner: PropertyCollectionPartner,
  ) {
    const tenant = await manager.getRepository(Tenant).findOne({ where: { id: order.tenantId } });
    const unit = await manager.getRepository(PropertyUnit).findOne({ where: { id: order.unitId } });
    return {
      receiptId: redemption.id,
      orderCode: order.code,
      payerName: tenant?.name || 'Tenant',
      unitNumber: unit?.unitNumber || '',
      amount: Number(redemption.amount),
      currency: redemption.currency,
      channel: redemption.channel,
      reference: redemption.reference,
      partnerName: partner.name,
      partnerType: partner.type,
      commissionAmount: Number(redemption.commissionAmount),
      receivedAt: redemption.receivedAt,
      orderStatus: order.status,
      totalPaid: Number(order.paidAmount),
      remainingAmount: Math.max(0, Number(order.expectedAmount) - Number(order.paidAmount)),
    };
  }

  async reconciliation(ownerId: string, partnerId?: string) {
    const qb = this.redemptions.createQueryBuilder('redemption')
      .where('redemption.ownerId = :ownerId', { ownerId })
      .orderBy('redemption.receivedAt', 'DESC')
      .take(5000);
    if (partnerId) qb.andWhere('redemption.partnerId = :partnerId', { partnerId });
    const rows = await qb.getMany();
    const partnerIds = [...new Set(rows.map((row) => row.partnerId))];
    const partners = partnerIds.length
      ? await this.partners.createQueryBuilder('partner').where('partner.id IN (:...ids)', { ids: partnerIds }).getMany()
      : [];
    const partnerMap = new Map(partners.map((row) => [row.id, row]));
    return {
      totals: {
        confirmedAmount: rows.filter((row) => row.status === 'CONFIRMED').reduce((sum, row) => sum + Number(row.amount), 0),
        commissionAmount: rows.filter((row) => row.status === 'CONFIRMED').reduce((sum, row) => sum + Number(row.commissionAmount), 0),
        reversedAmount: rows.filter((row) => row.status === 'REVERSED').reduce((sum, row) => sum + Number(row.amount), 0),
        count: rows.length,
      },
      rows: rows.map((row) => ({ ...row, partnerName: partnerMap.get(row.partnerId)?.name || '' })),
    };
  }

  async reverse(ownerId: string, redemptionId: string, reason: string) {
    if (!reason.trim()) throw new BadRequestException('Reversal reason is required');
    return this.dataSource.transaction(async (manager) => {
      const redemptionRepo = manager.getRepository(PropertyPaymentRedemption);
      const redemption = await redemptionRepo.createQueryBuilder('redemption')
        .setLock('pessimistic_write')
        .where('redemption.ownerId = :ownerId AND redemption.id = :id', { ownerId, id: redemptionId })
        .getOne();
      if (!redemption) throw new NotFoundException('Collection receipt not found');
      if (redemption.status === 'REVERSED') return redemption;

      const orderRepo = manager.getRepository(PropertyPaymentOrder);
      const order = await orderRepo.createQueryBuilder('order')
        .setLock('pessimistic_write')
        .where('order.ownerId = :ownerId AND order.id = :id', { ownerId, id: redemption.orderId })
        .getOne();
      if (!order) throw new NotFoundException('Payment order not found');

      const amount = Number(redemption.amount);
      order.paidAmount = Math.max(0, Number(order.paidAmount) - amount);
      order.paidAt = null;
      if (order.status !== 'CANCELLED') {
        order.status = Number(order.paidAmount) > 0 ? 'PARTIALLY_PAID' : 'ACTIVE';
      }
      await orderRepo.save(order);

      if (order.chargeId) {
        const chargeRepo = manager.getRepository(RentCharge);
        const charge = await chargeRepo.createQueryBuilder('charge')
          .setLock('pessimistic_write')
          .where('charge.ownerId = :ownerId AND charge.id = :id', { ownerId, id: order.chargeId })
          .getOne();
        if (charge) {
          charge.amountPaid = Math.max(0, Number(charge.amountPaid) - amount);
          charge.status = Number(charge.amountPaid) > 0 ? 'partial' : 'open';
          await chargeRepo.save(charge);
        }
      }

      await manager.getRepository(RentPayment).save(manager.getRepository(RentPayment).create({
        ownerId,
        chargeId: order.chargeId ?? null,
        tenantId: order.tenantId,
        unitId: order.unitId,
        amount: -amount,
        currency: order.currency,
        forMonth: monthStart(),
        paidAt: new Date(),
        method: 'TOKEN_REVERSAL',
        reference: `${order.code}:${redemption.id}:REVERSAL`,
        notes: reason.trim(),
      }));

      redemption.status = 'REVERSED';
      redemption.reversedAt = new Date();
      redemption.reversalReason = reason.trim();
      return redemptionRepo.save(redemption);
    });
  }
}
