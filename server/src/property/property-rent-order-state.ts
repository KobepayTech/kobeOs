import { randomBytes, randomInt } from 'node:crypto';
import { EntityManager, In } from 'typeorm';
import { PropertyPaymentOrder } from './property-payment-order.entity';
import { RentCharge } from './property.entity';

const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const liveStates = ['CREATED', 'ACTIVE'] as const;
export const remaining = (charge: RentCharge) => Math.max(0, money(Number(charge.amount) - Number(charge.amountPaid)));
const money = (amount: number) => Math.round(amount * 10000) / 10000;

export function isStaleRentOrder(order: PropertyPaymentOrder, charge: RentCharge): boolean {
  // Null on legacy orders. The ordinary ledger balance check still applies.
  return order.chargePaidAtIssue != null && (money(Number(order.chargePaidAtIssue)) !== money(Number(charge.amountPaid)) ||
    (order.chargeUpdatedAtIssue != null && order.chargeUpdatedAtIssue.getTime() !== charge.updatedAt.getTime()));
}

export async function currentRentOrder(tx: EntityManager, charge: RentCharge) {
  const matches = await tx.getRepository(PropertyPaymentOrder).find({
    where: { ownerId: charge.ownerId, chargeId: charge.id, status: In([...liveStates]) },
    order: { createdAt: 'DESC' },
  });
  return matches.find(order => order.expiresAt.getTime() >= Date.now() && Number(order.expectedAmount) <= remaining(charge) && !isStaleRentOrder(order, charge));
}

// The caller has locked this invoice row, serializing concurrent prepares and
// rotating drafts without taking any order locks in the opposite direction.
export async function prepareRentOrder(tx: EntityManager, charge: RentCharge, currency: string, previous?: PropertyPaymentOrder) {
  if (charge.status === 'waived' || charge.status === 'paid' || remaining(charge) <= 0) return null;
  const existing = await currentRentOrder(tx, charge);
  if (existing) return existing;
  const orders = tx.getRepository(PropertyPaymentOrder);
  return orders.save(orders.create({
    ownerId: charge.ownerId,
    code: `RNT${Array.from({length: 10}, () => alphabet[randomInt(0, alphabet.length)]).join('')}`,
    publicToken: randomBytes(24).toString('hex'),
    tenantId: charge.tenantId,
    unitId: charge.unitId,
    chargeId: charge.id,
    chargePaidAtIssue: Number(charge.amountPaid),
    chargeUpdatedAtIssue: charge.updatedAt,
    invoiceReference: previous?.invoiceReference || charge.period,
    expectedAmount: remaining(charge),
    paidAmount: 0,
    currency,
    allowedVariance: 0,
    partialAllowed: previous?.partialAllowed ?? true,
    allowedChannels: previous?.allowedChannels ?? ['CASH', 'BANK', 'MOBILE_MONEY'],
    assignedPartnerId: previous?.assignedPartnerId ?? null,
    status: 'CREATED',
    expiresAt: new Date(Date.now() + 7 * 86_400_000),
  }));
}
