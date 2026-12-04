import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeTotals, partnerAmount, periodFor, totalSharePercent, type LedgerEntry, type OrderLike } from '../src/lib/partnerShares.ts';

const all = { from: null, to: null };

describe('business partner shares', () => {
  const orders: OrderLike[] = [
    { total: 1000, status: 'delivered', paymentStatus: 'paid', date: '2026-11-02' },
    { total: 500, status: 'pending', paymentStatus: 'paid', pricing: 'dealer', date: '2026-11-03' },
    { total: 900, status: 'cancelled', paymentStatus: 'paid', date: '2026-11-04' },
    { total: 700, status: 'pending', paymentStatus: 'pending', date: '2026-11-05' },
    { total: 300, status: 'refunded', paymentStatus: 'refunded', date: '2026-11-05' },
  ];
  const entries: LedgerEntry[] = [
    { id: 'a', kind: 'income', source: 'dealers', amount: 2000, date: '2026-11-06' },
    { id: 'b', kind: 'income', source: 'other', amount: 50000, date: '2026-11-06' },
    { id: 'c', kind: 'expense', category: 'Rent', amount: 1500, date: '2026-11-07' },
    { id: 'd', kind: 'expense', category: 'Ads', amount: 400, date: '2026-10-07' },
  ];

  it('shares only paid store and dealer sales, minus expenses', () => {
    const t = computeTotals(orders, entries, all);
    assert.equal(t.storeSales, 1000);
    assert.equal(t.dealerSales, 2500);
    assert.equal(t.otherIncome, 50000);
    assert.equal(t.expenses, 1900);
    assert.equal(t.profit, 1600);
  });

  it('filters by period', () => {
    const t = computeTotals(orders, entries, { from: '2026-11-01', to: '2026-11-30' });
    assert.equal(t.expenses, 1500);
    assert.equal(t.profit, 2000);
  });

  it('splits by share percent', () => {
    assert.equal(partnerAmount(2000, 60), 1200);
    assert.equal(partnerAmount(-1000, 25), -250);
    assert.equal(totalSharePercent([{ sharePercent: 60 }, { sharePercent: 40 }]), 100);
  });

  it('uses the Indian financial year', () => {
    assert.deepEqual(periodFor('thisYear', new Date(2026, 10, 17)), { from: '2026-04-01', to: '2027-03-31' });
    assert.deepEqual(periodFor('thisYear', new Date(2027, 1, 1)), { from: '2026-04-01', to: '2027-03-31' });
    assert.deepEqual(periodFor('lastMonth', new Date(2026, 0, 15)), { from: '2025-12-01', to: '2025-12-31' });
  });
});

it('sales through a no-investment partner code are counted inside store sales', () => {
  const t = computeTotals(
    [
      { total: 1000, status: 'delivered', paymentStatus: 'paid', date: '2026-12-01' },
      { total: 500, status: 'delivered', paymentStatus: 'paid', partnerCode: 'ANU1', date: '2026-12-02' },
      { total: 700, status: 'cancelled', paymentStatus: 'paid', partnerCode: 'ANU1', date: '2026-12-02' },
      { total: 900, status: 'delivered', paymentStatus: 'paid', pricing: 'dealer', partnerCode: 'X', date: '2026-12-02' },
    ],
    [],
    { from: null, to: null },
  );
  assert.deepEqual([t.storeSales, t.partnerCodeSales, t.partnerCodeOrders, t.dealerSales], [1500, 500, 1, 900]);
});
