import { InboundPayment } from '../mobile-money/mobile-money.entity';
import { parsePaymentSms } from '../mobile-money/payment-sms-parser';
import { assertPropertySettlement, PropertyPaymentOrderService } from './property-payment-order.service';

describe('Property payment settlement', () => {
  const order = { code: 'RNTABCD234567', currency: 'TZS' };
  const amount = 50_000;
  const inbound = Object.assign(new InboundPayment(), {
    deviceId: 'property-forwarder',
    status: 'RECEIVED',
    currency: 'TZS',
    consumedBy: '',
    consumedRef: '',
    ...parsePaymentSms(
      'CRDB: You have received TZS50,000.00. Payment reference: RNTABCD234567. REF:FT262024HV5R',
    ),
  });

  it('matches the payer reference separately from the provider transaction ID', () => {
    expect(inbound.transactionId).toBe('FT262024HV5R');
    expect(inbound.reference).toBe(order.code);
    expect(() => assertPropertySettlement(inbound, order, amount, 'BANK')).not.toThrow();
  });

  it.each([
    { reference: 'RNTABCD234568' },
    { reference: '' },
    { amount: 49_999 },
    { currency: 'USD' },
    { provider: 'MPESA' },
    { direction: 'SENT' },
    { status: 'FAILED' },
    { consumedBy: 'property' },
    { deviceId: '' },
    { transactionId: 'SMS-SYNTHETIC' },
  ])('rejects mismatched or unusable evidence %j', (changes) => {
    const payment = Object.assign(new InboundPayment(), inbound, changes);
    expect(() => assertPropertySettlement(payment, order, amount, 'BANK')).toThrow();
  });

  it('rejects an unknown provider transaction', () => {
    expect(() => assertPropertySettlement(null, order, amount, 'BANK')).toThrow();
  });
});

describe('Property balance codes', () => {
  it('replaces the first code with one for the unpaid 20,000 and blocks a second replacement', async () => {
    const original = {
      id: 'original', ownerId: 'owner', code: 'RNTABCD234567', publicToken: 'original-qr',
      status: 'PARTIALLY_PAID', expectedAmount: 50_000, paidAmount: 30_000,
      currency: 'TZS', chargeId: null, tenantId: 'tenant', unitId: 'unit',
      invoiceReference: 'NOV-RENT', partialAllowed: true, allowedChannels: ['BANK'],
    };
    const repo = {
      findOne: jest.fn().mockResolvedValue(original),
      create: jest.fn((data) => data),
      save: jest.fn(async (data) => data),
    };
    const service = Object.assign(Object.create(PropertyPaymentOrderService.prototype) as PropertyPaymentOrderService, {
      dataSource: { transaction: (work: (manager: unknown) => unknown) => work({ getRepository: () => repo }) },
    });
    const next = await service.issueBalanceCode('owner', 'original');
    expect(next).toMatchObject({ expectedAmount: 20_000, paidAmount: 0, chargeId: null, status: 'CREATED', invoiceReference: 'NOV-RENT' });
    expect(next.code).not.toBe(original.code);
    expect(next.publicToken).not.toBe(original.publicToken);
    expect(original).toMatchObject({ status: 'CANCELLED', paidAmount: 30_000 });
    expect(repo.findOne).toHaveBeenCalledWith({
      where: { ownerId: 'owner', id: 'original' }, lock: { mode: 'pessimistic_write' },
    });
    await expect(service.issueBalanceCode('owner', 'original')).rejects.toThrow('not waiting');
  });
});
