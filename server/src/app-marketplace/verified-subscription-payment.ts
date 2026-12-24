import { BadRequestException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { PalmPesaCheckoutPayment, PalmPesaService } from '../creators/palmpesa.service';
import { AppPaymentReceipt } from './app-payment-receipt.entity';

export interface SubscriptionOrder {
  transactionId?: string | null;
  palmPesaOrderId?: string | null;
  amountTzs: number;
}
export type VerifiedPayment = { orderId: string; transactionId: string; status: string; reference?: string | null; channel?: string | null };
export function validateSubscriptionPhone(phone: string) {
  if (typeof phone !== 'string' || !/^(?:(?:\+?255|0)?[67]\d{8})$/.test(phone.replace(/[\s-]/g,''))) {
    throw new BadRequestException('Enter a valid Tanzania mobile money phone number.');
  }
}
// EXPIRED is deliberately not retried with a new transaction: the provider documents late completion.
export const finalFailure = (status: string) => ['FAILED','CANCELLED','REJECTED','INITIATION_FAILED'].includes(status);

export function validateCheckout(payment: PalmPesaCheckoutPayment, transactionId: string, amount: number, expectedOrderId?: string | null) {
  if (!payment.order_id?.startsWith('PALMPESAV2') || (expectedOrderId && payment.order_id !== expectedOrderId)
      || payment.transaction_id !== transactionId || payment.currency !== 'TZS'
      || !Number.isSafeInteger(amount) || amount <= 0 || payment.amount !== amount) {
    throw new BadRequestException('PalmPesa payment does not match the subscription.');
  }
  return payment;
}

export async function verifySubscriptionPayment(palm: PalmPesaService, record: SubscriptionOrder, hint?: string): Promise<VerifiedPayment | null> {
  const tx = record.transactionId;
  const order = record.palmPesaOrderId ?? hint;
  if (!tx || !order || (hint && hint !== order)) return null;
  const amount = Number(record.amountTzs);
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new BadRequestException('Invalid recorded payment amount.');
  if (order.startsWith('PALMPESAV2')) {
    const p = validateCheckout(await palm.checkoutPaymentStatus(order), tx, amount, order);
    return { orderId: order, transactionId: tx, status: p.status, reference: p.reference, channel: p.channel };
  }
  // Old API takes TZS only. Never accept an unbound callback or a guessed legacy order ID.
  if (!record.palmPesaOrderId) return null;
  const res = await palm.getOrderStatus(order);
  const p = res.data?.find(x => x.order_id === order && x.reference === tx);
  if (!p || !p.amount?.trim() || Number(p.amount) !== amount) throw new BadRequestException('PalmPesa order does not match the subscription.');
  return { orderId: order, transactionId: tx, status: p.payment_status, reference: p.transid, channel: p.channel };
}

export async function recordVerifiedPayment(manager: EntityManager, payment: VerifiedPayment, amount: number, appId: string) {
  if (payment.status !== 'COMPLETED') throw new BadRequestException('Payment is not complete.');
  await manager.getRepository(AppPaymentReceipt).createQueryBuilder().insert().values({
    transactionId: payment.transactionId, orderId: payment.orderId, appId, provider: 'palmpesa',
    amount, currency: 'TZS',
  }).orIgnore().execute();
  const stored = await manager.getRepository(AppPaymentReceipt).findOneBy({ transactionId: payment.transactionId });
  if (!stored || stored.orderId !== payment.orderId || stored.appId !== appId || stored.provider !== 'palmpesa'
      || stored.currency !== 'TZS' || Number(stored.amount) !== amount) {
    throw new BadRequestException('Conflicting subscription payment receipt.');
  }
}
