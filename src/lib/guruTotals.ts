/** What each customer bought: paid orders that were not cancelled, returned or refunded. */
export const guruPurchases = (
  orders: Array<{ userId?: string; status?: string; paymentStatus?: string; total?: number }>,
): Map<string, { orders: number; total: number }> => {
  const out = new Map<string, { orders: number; total: number }>();
  for (const o of orders) {
    if (!o.userId || o.paymentStatus !== 'paid' || ['cancelled', 'returned', 'refunded'].includes(o.status || '')) continue;
    const sum = out.get(o.userId) ?? { orders: 0, total: 0 };
    out.set(o.userId, { orders: sum.orders + 1, total: sum.total + (Number(o.total) || 0) });
  }
  return out;
};
