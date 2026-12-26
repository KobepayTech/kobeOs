import { ErpService } from '../src/erp/erp.service';

describe('ERP reports sales totals', () => {
  const owner = 'owner-test';
  const createdAt = new Date(2026, 11, 10);
  const order = (currency: string, total: string, status = 'COMPLETED') => ({ currency, total, status, createdAt });
  const setup = (rows: ReturnType<typeof order>[]) => {
    const find = jest.fn().mockResolvedValue(rows);
    const empty = { find: jest.fn().mockResolvedValue([]) };
    const erp = new ErpService(empty as never, { find } as never, null as never, null as never, null as never, empty as never, null as never, null as never);
    return { erp, find };
  };

  beforeEach(() => jest.useFakeTimers().setSystemTime(createdAt));
  afterEach(() => jest.useRealTimers());

  it('groups completed order amounts by currency without changing the legacy owner-scoped report', async () => {
    const { erp, find } = setup([
      order('TZS', '12000'), order('USD', '15.5'), order('USD', '10'), order('TZS', '900', 'PENDING'),
    ]);
    const report = await erp.getReports(owner);
    expect(find).toHaveBeenCalledWith({ where: { ownerId: owner } });
    const totals = [{ currency: 'TZS', revenue: 12000 }, { currency: 'USD', revenue: 25.5 }];
    expect(report.summary).toMatchObject({ totalRevenue: 12025.5, totalOrders: 4, completedOrders: 3, revenueByCurrency: totals });
    expect(report.monthly.at(-1)).toMatchObject({ period: '2026-12', orders: 3, revenueByCurrency: totals });
    expect(report.monthly.at(-2)).toMatchObject({ period: '2026-11', orders: 0, revenueByCurrency: [] });
  });

  it('withholds currency totals when an order has unrecognizable currency data', async () => {
    const { erp } = setup([order('USD', '10'), order('', '12')]);
    const report = await erp.getReports(owner);
    expect(report.summary.revenueByCurrency).toBeNull();
    expect(report.monthly.at(-1)).toMatchObject({ orders: 2, revenueByCurrency: null });
  });
});
