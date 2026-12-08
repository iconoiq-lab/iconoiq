import { test } from 'node:test';
import assert from 'node:assert/strict';
import admin from 'firebase-admin';
import { FakeFirestore } from './helpers/fakeFirestore.ts';
import { partnerAccount, reconcileRewards } from '../api/notify-order.ts';
import { resolvePartnerCode } from '../api/create-order.ts';
import { cleanRedeemDays, isRedeemDay, nextRedeemDay, ownPercent, partnerLoginEmail, redeemDaysText } from '../src/lib/partner.ts';

// Client voice note 2026-12-08: per-coupon percentages, code login, 3-column table, redeem days.
const T = (ms: number) => admin.firestore.Timestamp.fromMillis(ms);
const IST = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d, 6) - 5.5 * 3600 * 1000; // 06:00 IST

test('redeem days: 15th and 30th by default; 30 = last day of a shorter month', () => {
  assert.deepEqual(cleanRedeemDays(undefined), [15, 30]);
  assert.deepEqual(cleanRedeemDays('30, 15, 15, 0, 40'), [15, 30]);
  assert.equal(isRedeemDay([15, 30], IST(2026, 12, 15)), true);
  assert.equal(isRedeemDay([15, 30], IST(2026, 12, 16)), false);
  assert.equal(isRedeemDay([15, 30], IST(2027, 2, 28)), true, 'February: the 28th stands in for the 30th');
  assert.equal(nextRedeemDay([15, 30], IST(2026, 12, 8)), '15 Dec');
  assert.equal(nextRedeemDay([15, 30], IST(2026, 12, 31)), '15 Jan');
  assert.equal(redeemDaysText([15, 30]), '15th and 30th');
  assert.equal(partnerLoginEmail(' Ravi15 '), 'ravi15@partner.iconoiq.com');
  assert.equal(ownPercent(''), undefined);
  assert.equal(ownPercent(15), 15);
  assert.equal(ownPercent(95), undefined);
});

function fakeAuth() {
  const users = new Map<string, { email: string; password: string }>();
  return {
    users,
    async createUser(u: { email: string; password: string }) {
      if ([...users.values()].some((x) => x.email === u.email)) throw Object.assign(new Error('exists'), { code: 'auth/email-already-exists' });
      const uid = `u${users.size + 1}`;
      users.set(uid, { email: u.email, password: u.password });
      return { uid };
    },
    async updateUser(uid: string, u: { password: string }) {
      users.get(uid)!.password = u.password;
      return { uid };
    },
    async getUser(uid: string) {
      return { uid };
    },
  };
}

test('admin makes a coupon partner: login from the code, own percentages at checkout and on delivery', async () => {
  const db = new FakeFirestore();
  db.applySet('siteSettings/rewards', { enabled: false }, false);
  db.applySet('partnerSettings/main', { enabled: true, customerDiscountPercent: 5, silverPercent: 15 }, false);
  const auth = fakeAuth();
  const asDb = db as any;
  const body = { op: 'create', name: 'Ravi', phone: '9876543210', city: 'Adoni', state: 'AP', code: 'ravi15', customerPercent: 15, commissionPercent: 10, password: 'secret123' };
  const r = await partnerAccount(auth as any, asDb, body, 'admin1', T(Date.now()));
  assert.equal(r.status, 200);
  const uid = String(r.body.uid);
  assert.equal(auth.users.get(uid)!.email, 'ravi15@partner.iconoiq.com');
  assert.equal(db.read(`partners/${uid}`)!.status, 'approved');
  assert.equal(db.read('partnerCodes/RAVI15')!.customerPercent, 15);
  assert.equal((await partnerAccount(auth as any, asDb, body, 'admin1', T(Date.now()))).status, 409, 'a code is used once');
  assert.equal((await partnerAccount(auth as any, asDb, { ...body, code: 'NEW1', password: 'short' }, 'admin1', T(Date.now()))).status, 400);

  // Checkout: 15% off for the customer (not the shop-wide 5%).
  assert.equal((await resolvePartnerCode('RAVI15', 'cust1', 2000, asDb))!.percent, 15);

  // Delivered: 10% of the value after the discount, with the customer's name and the purchase value.
  db.applySet('payments/rz1', { uid: 'cust1', amountPaise: 170000, base: 1700, points: 0, pointsValue: 0, cashback: 0, partnerUid: uid, partnerCode: 'RAVI15', partnerSales: 1700, partnerUnits: 1, partnerFamily: false, partnerSavings: 0 }, false);
  db.applySet('orders/rz1', { userId: 'cust1', orderId: 'ORD-1', razorpayOrderId: 'rz1', status: 'delivered', paymentStatus: 'paid', total: 1700, deliveredAt: T(Date.now()), shippingAddress: { fullName: 'Lakshmi' } }, false);
  await reconcileRewards(asDb, 'rz1', db.read('orders/rz1')!);
  const e = db.read(`partners/${uid}/earnings/rz1`)!;
  assert.equal(e.rate, 10);
  assert.equal(e.amount, 170);
  assert.equal(e.sales, 1700);
  assert.equal(e.customerName, 'Lakshmi');

  // Password reset only for code-login partners.
  assert.equal((await partnerAccount(auth as any, asDb, { op: 'password', uid, password: 'newpass99' }, 'admin1', T(Date.now()))).status, 200);
  assert.equal(auth.users.get(uid)!.password, 'newpass99');
});
