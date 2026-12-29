import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import admin from 'firebase-admin';
import { FakeFirestore } from './helpers/fakeFirestore.ts';
import { guruPortal, linkGuruKits, reconcileRewards } from '../api/notify-order.ts';
import { checkGuruAcademy, checkGuruStudent, guruFees, guruPhone, guruRegistrationTotal, guruScheme, guruSchemeGives, guruSplit } from '../src/lib/guru.ts';

type Db = Parameters<typeof guruPortal>[0];
type Auth = Parameters<typeof guruPortal>[1];
const asDb = (db: FakeFirestore) => db as unknown as Db;
const at = (ms: number) => admin.firestore.Timestamp.fromMillis(ms);
const T0 = Date.UTC(2026, 11, 29);
const NOW = at(T0);
const input = { name: 'Asha Rao', age: '9', email: 'Asha@Example.com', parentName: 'Ravi Rao', phone: '+91 91234 56780' };
const academy = { academy: 'Sri Academy', name: 'Lakshmi Devi', phone: '9123456780', city: 'Hyderabad', partnerCode: 'good1' };

/** A stand-in Razorpay: orders made here, `state` decides whether they are paid. */
type Rzp = { status: string; amount: number; amount_paid: number; notes: Record<string, string>; payments: string[] };
let orders: Map<string, Rzp>;
const realFetch = globalThis.fetch;
beforeEach(() => {
  process.env.RAZORPAY_KEY_ID = 'rzp_test_x';
  process.env.RAZORPAY_KEY_SECRET = 'secret';
  orders = new Map();
  globalThis.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
    const path = String(url).split('/v1/')[1];
    const json = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 404, json: async () => body });
    if (init?.method === 'POST') {
      const b = JSON.parse(init.body || '{}');
      const id = `order_${orders.size + 1}`;
      orders.set(id, { status: 'created', amount: b.amount, amount_paid: 0, notes: b.notes, payments: [] });
      return json({ id, ...orders.get(id) });
    }
    const [, id, sub] = path.split('/');
    const o = orders.get(id);
    if (!o) return json({}, false);
    return json(sub === 'payments' ? { items: o.payments.map((status) => ({ status })) } : { id, ...o });
  }) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});
const pay = (id: string) => Object.assign(orders.get(id)!, { status: 'paid', amount_paid: orders.get(id)!.amount });


/** A stand-in for Firebase Auth: who has a login and with which password. */
let logins: Map<string, { email: string; password: string }>;
beforeEach(() => {
  logins = new Map();
});
const auth = {
  createUser: async ({ email, password }: { email: string; password: string }) => {
    if ([...logins.values()].some((l) => l.email === email)) throw Object.assign(new Error('taken'), { code: 'auth/email-already-exists' });
    const uid = `new${logins.size + 1}`;
    logins.set(uid, { email, password });
    return { uid };
  },
  updateUser: async (uid: string, p: { password: string }) => {
    logins.set(uid, { ...logins.get(uid)!, ...p });
  },
  deleteUser: async (uid: string) => {
    if (!logins.delete(uid)) throw Object.assign(new Error('gone'), { code: 'auth/user-not-found' });
  },
} as unknown as Auth;

const shop = () => {
  const db = new FakeFirestore();
  const g = { status: 'active', studentSeq: 0, phone: '9123456780', city: 'Hyderabad' };
  db.docs.set('gurus/t1', { ...g, uid: 't1', loginId: 'GURU1', name: 'Teacher', academy: 'Sri Academy', partnerCode: 'GOOD1' });
  db.docs.set('gurus/t2', { ...g, uid: 't2', loginId: 'GURU2', name: 'Other', academy: 'B' });
  db.docs.set('products/kitA', { name: 'Kit A', flags: { isActive: true }, inventory: { stock: 50, sku: 'A' } });
  db.docs.set('products/kitB', { name: 'Kit B', flags: { isActive: true }, inventory: { stock: 3 } });
  db.docs.set('products/old', { name: 'Old', flags: { isActive: false }, inventory: { stock: 9 } });
  db.docs.set('guruSchemes/s41', { name: '4+1', kind: 'free', buy: 4, free: 1, active: true });
  db.docs.set('guruSchemes/coin', { name: 'Gold coin', kind: 'gift', buy: 10, gift: '1 gold coin', active: true });
  db.docs.set('guruSchemes/off', { name: 'Old offer', kind: 'free', buy: 1, free: 1, active: false });
  db.docs.set('partnerCodes/GOOD1', { uid: 'p1', active: true, customerPercent: 50 });
  db.docs.set('partnerCodes/OFF01', { uid: 'p2', active: false });
  db.docs.set('partners/p1', { name: 'Partner One', status: 'approved', code: 'GOOD1', customerPercent: 50, commissionPercent: 15 });
  return db;
};
const run = (db: FakeFirestore, body: Record<string, unknown>, uid = 't1', isAdmin = false, now = NOW) => guruPortal(asDb(db), auth, uid, isAdmin, body, now);
const boss = (db: FakeFirestore, body: Record<string, unknown>) => run(db, body, 'boss', true);
let enrolledSoFar = 0;
const enroll = async (db: FakeFirestore, n: number, uid = 't1') => {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) ids.push(String((await run(db, { op: 'enroll', input: { ...input, name: `Student ${++enrolledSoFar}` } }, uid)).body.id));
  return ids;
};
const register = async (db: FakeFirestore, n: number) => {
  const ids = await enroll(db, n);
  const id = String((await run(db, { op: 'register', ids })).body.razorpayOrderId);
  pay(id);
  assert.equal((await run(db, { op: 'confirm', id })).body.state, 'paid');
  return ids;
};
const read = (db: FakeFirestore, id: string) => db.read(`guruStudents/${id}`)!;
const has = (db: FakeFirestore, ids: string[], productId = 'kitA') => ids.filter((id) => read(db, id).courses[productId]);

// ── Pure rules ───────────────────────────────────────────────────────────────

test('the enrollment form is cleaned and every wrong field is named', () => {
  const ok = checkGuruStudent(input);
  assert.deepEqual(ok.errors, {});
  assert.deepEqual(ok.value, { name: 'Asha Rao', age: 9, email: 'asha@example.com', parentName: 'Ravi Rao', phone: '9123456780' });
  assert.deepEqual(Object.keys(checkGuruStudent({}).errors).sort(), ['age', 'email', 'name', 'parentName', 'phone']);
  for (const age of ['', '1', '100', '7.5', 'nine']) assert.ok(checkGuruStudent({ ...input, age }).errors.age, `age ${age}`);
  assert.equal(guruPhone('09123456780'), '9123456780');
  assert.equal(guruPhone('12345'), '');
  assert.deepEqual(checkGuruAcademy(academy).errors, {});
  assert.ok(checkGuruAcademy({ ...academy, partnerCode: 'a!' }).errors.partnerCode);
  assert.ok(checkGuruAcademy({ ...academy, incentiveOn: true }).errors.incentivePercent);
});

test('registration is 190 a student, with tax only when the shop switched it on', () => {
  assert.deepEqual(guruFees(undefined), { fee: 190, taxPercent: 0 });
  assert.deepEqual(guruFees({ admissionFee: '250', taxPercent: 18 }), { fee: 250, taxPercent: 0 });
  assert.deepEqual(guruFees({ admissionFee: -5, taxOn: true, taxPercent: 18 }), { fee: 190, taxPercent: 18 });
  assert.deepEqual(guruRegistrationTotal(10, { fee: 190, taxPercent: 0 }), { subtotal: 1900, tax: 0, total: 1900 });
  assert.deepEqual(guruRegistrationTotal(3, { fee: 190, taxPercent: 18 }), { subtotal: 570, tax: 102.6, total: 672.6 });
});

test('schemes: 1+1, 4+1, 8+1 and a gold coin', () => {
  const free = (buy: number, n: number) => guruSchemeGives({ kind: 'free', buy, free: 1, gift: '' }, n).freeKits;
  assert.deepEqual([free(1, 3), free(4, 3), free(4, 4), free(4, 10), free(8, 16)], [3, 0, 1, 2, 2]);
  const coin = { kind: 'gift' as const, buy: 10, free: 0, gift: '1 gold coin' };
  assert.equal(guruSchemeGives(coin, 9).gift, '');
  assert.equal(guruSchemeGives(coin, 25).gift, '1 gold coin');
  assert.deepEqual(guruSchemeGives(null, 5), { freeKits: 0, gift: '' });
  assert.equal(guruScheme('x', { name: 'Bad', kind: 'free', buy: 4, free: 0 }), null);
  assert.equal(guruScheme('x', { name: 'Bad', kind: 'gift', buy: 4, gift: '' }), null);
});

test('the margin split: the incentive is inside the share of the Guru', () => {
  const s = guruSplit({ listValue: 20000, discount: 10000, paidValue: 10000, partnerPercent: 15, incentivePercent: 10 });
  assert.deepEqual(s, { guruPercent: 50, guruAmount: 10000, incentivePercent: 10, incentiveAmount: 2000, partnerPercent: 15, partnerAmount: 1500 });
  assert.equal(guruSplit({ listValue: 100, discount: 5, paidValue: 95, partnerPercent: 0, incentivePercent: 10 }).incentivePercent, 5);
});

// ── Academies ────────────────────────────────────────────────────────────────

test('only an admin makes, changes, switches and deletes academies', async () => {
  const db = shop();
  for (const op of ['academy-create', 'academy-edit', 'academy-password', 'academy-status', 'academy-delete']) {
    assert.equal((await run(db, { op, uid: 't1', input: academy, password: 'longenough', status: 'inactive' })).status, 403, op);
  }
  const bad = await boss(db, { op: 'academy-create', input: { ...academy, loginId: 'ab', partnerCode: 'NOPE1' }, password: 'short' });
  assert.deepEqual(Object.keys(bad.body.errors as object).sort(), ['loginId', 'partnerCode', 'password']);
  assert.equal(logins.size, 0);

  const made = await boss(db, { op: 'academy-create', input: { ...academy, loginId: 'sri 001' }, password: 'longenough' });
  assert.equal(made.status, 200);
  const uid = String(made.body.uid);
  assert.equal(logins.get(uid)!.email, 'sri001@guru.iconoiq.com');
  assert.equal(db.read(`gurus/${uid}`)!.partnerCode, 'GOOD1');
  assert.equal(db.read(`gurus/${uid}`)!.status, 'active');
  assert.equal(db.read(`users/${uid}`)!.role, 'user');
  assert.ok(!JSON.stringify([...db.docs.values()]).includes('longenough'), 'the password is never stored');
  assert.deepEqual(Object.keys((await boss(db, { op: 'academy-create', input: { ...academy, loginId: 'SRI001' }, password: 'longenough' })).body.errors as object), ['loginId']);

  assert.equal((await boss(db, { op: 'academy-password', uid, password: 'another-one' })).status, 200);
  assert.equal(logins.get(uid)!.password, 'another-one');
  assert.equal((await boss(db, { op: 'academy-edit', uid, input: { ...academy, partnerCode: 'OFF01' } })).status, 400);
  assert.equal((await boss(db, { op: 'academy-edit', uid, input: { ...academy, incentiveOn: true, incentivePercent: 60 } })).status, 400, 'more than the 50% of the Guru');
  assert.equal((await boss(db, { op: 'academy-edit', uid, input: { ...academy, incentiveOn: true, incentivePercent: 10, incentiveFor: 'Junior teachers' } })).status, 200);
  assert.equal(db.read(`gurus/${uid}`)!.incentivePercent, 10);
  assert.equal(db.read(`gurus/${uid}`)!.loginId, 'SRI001', 'an edit keeps the user ID');
});

test('a switched-off academy can do nothing; money already paid is still finished', async () => {
  const db = shop();
  const ids = await enroll(db, 1);
  const id = String((await run(db, { op: 'register', ids })).body.razorpayOrderId);
  await boss(db, { op: 'academy-status', uid: 't1', status: 'inactive' });
  for (const op of ['enroll', 'edit', 'remove', 'register', 'course', 'give']) assert.equal((await run(db, { op, ids, id: ids[0], input })).status, 403, op);
  pay(id);
  assert.equal((await run(db, { op: 'confirm', id })).body.state, 'paid');
  await boss(db, { op: 'academy-status', uid: 't1', status: 'active' });
  assert.equal((await run(db, { op: 'enroll', input })).status, 200);
});

test('deactivate removes the login, the academy and its students, and keeps the bills', async () => {
  const db = shop();
  logins.set('t1', { email: 'guru1@guru.iconoiq.com', password: 'x' });
  const ids = await register(db, 2);
  assert.equal((await boss(db, { op: 'academy-delete', uid: 't1' })).status, 200);
  assert.equal(logins.has('t1'), false);
  assert.equal(db.read('gurus/t1')!.status, 'deleted');
  assert.deepEqual(ids.map((id) => read(db, id).status), ['removed', 'removed']);
  assert.ok(db.read('guruBills/order_1'));
  assert.equal((await run(db, { op: 'enroll', input })).status, 403);
  assert.equal((await boss(db, { op: 'academy-status', uid: 't1', status: 'active' })).status, 404);
});

test('a teacher record of the first portal, on the admin account, is never an academy: its login cannot be deleted or changed', async () => {
  const db = shop();
  logins.set('boss', { email: 'admin@example.com', password: 'x' });
  db.docs.set('gurus/boss', { uid: 'boss', name: 'Old', academy: 'Old', partnerCode: '' });
  for (const op of ['academy-delete', 'academy-password', 'academy-status', 'academy-edit']) {
    assert.equal((await boss(db, { op, uid: 'boss', password: 'another-one-1', status: 'inactive', input: {} })).status, 404, op);
  }
  assert.deepEqual(logins.get('boss'), { email: 'admin@example.com', password: 'x' });
  assert.equal((await run(db, { op: 'enroll', input }, 'boss')).status, 403);
});

test('someone without an academy login gets nothing', async () => {
  const db = shop();
  for (const op of ['enroll', 'register', 'confirm', 'course', 'give', 'sync', 'edit', 'remove']) assert.equal((await run(db, { op, input }, 'customer')).status, 403, op);
  assert.equal((await run(db, { op: 'nonsense' })).status, 400);
});

// ── 1. Enrollment ────────────────────────────────────────────────────────────

test('enrolling is free, numbers the student and refuses the same student twice', async () => {
  const db = shop();
  const a = await run(db, { op: 'enroll', input });
  assert.equal(a.body.studentNo, 'GURU1-001');
  assert.equal(orders.size, 0, 'no payment');
  assert.equal(read(db, String(a.body.id)).stage, 'enrolled');
  assert.equal((await run(db, { op: 'enroll', input: { ...input, name: 'asha  rao' } })).status, 409);
  assert.equal((await run(db, { op: 'enroll', input: { ...input, name: 'Bala' } })).body.studentNo, 'GURU1-002');
  assert.equal((await run(db, { op: 'enroll', input }, 't2')).body.studentNo, 'GURU2-001', 'another academy has its own list');
  assert.equal((await run(db, { op: 'enroll', input: { ...input, parentName: '' } })).status, 400);
});

test('an academy corrects its own students and removes them only before registration', async () => {
  const db = shop();
  const [a, b] = await enroll(db, 2);
  assert.equal((await run(db, { op: 'edit', id: a, input }, 't2')).status, 404);
  assert.equal((await run(db, { op: 'edit', id: a, input: { ...input, age: 11 } })).status, 200);
  assert.equal(read(db, a).age, 11);
  assert.equal((await run(db, { op: 'remove', id: b })).status, 200);
  const id = String((await run(db, { op: 'register', ids: [a] })).body.razorpayOrderId);
  pay(id);
  await run(db, { op: 'confirm', id });
  assert.equal((await run(db, { op: 'remove', id: a })).status, 409);
  assert.equal((await boss(db, { op: 'remove', id: a })).status, 200);
});

// ── 2. Registration ──────────────────────────────────────────────────────────

test('ten students are one payment of 1,900; only the payment registers them and makes the bill', async () => {
  const db = shop();
  const ids = await enroll(db, 12);
  const start = await run(db, { op: 'register', ids: ids.slice(0, 10) });
  assert.equal(start.body.amount, 190000);
  const id = String(start.body.razorpayOrderId);
  assert.equal(orders.get(id)!.notes.rw_uid, undefined, 'the fee must never become a shop payment');
  assert.equal((await run(db, { op: 'confirm', id })).body.state, 'unpaid');
  Object.assign(orders.get(id)!, { status: 'attempted', payments: ['created'] });
  assert.equal((await run(db, { op: 'confirm', id })).body.state, 'waiting');
  assert.ok(ids.every((s) => read(db, s).stage === 'enrolled'));
  assert.equal(db.read(`guruBills/${id}`), undefined);

  pay(id);
  assert.equal((await run(db, { op: 'confirm', id }, 't2')).status, 404, "someone else's payment");
  await Promise.all([run(db, { op: 'confirm', id }), run(db, { op: 'confirm', id }), run(db, { op: 'sync' })]);
  assert.equal(ids.filter((s) => read(db, s).stage === 'registered').length, 10);
  const bill = db.read(`guruBills/${id}`)!;
  assert.equal(bill.no, 'REG-0001');
  assert.equal(bill.total, 1900);
  assert.equal(bill.students.length, 10);
  assert.equal(bill.guru.academy, 'Sri Academy');
  assert.equal(bill.paidTwice, undefined);
  assert.equal(db.read('guruCounters/bills')!.registration, 1);
  assert.equal(db.read(`payments/${id}`), undefined);
  assert.equal((await run(db, { op: 'register', ids: [ids[0]] })).status, 409, 'already registered');
});

test('the fee and tax the shop saved are used', async () => {
  const db = shop();
  db.docs.set('siteSettings/guruPortal', { admissionFee: 200, taxOn: true, taxPercent: 18 });
  const id = String((await run(db, { op: 'register', ids: await enroll(db, 3) })).body.razorpayOrderId);
  assert.equal(orders.get(id)!.amount, 70800);
  pay(id);
  await run(db, { op: 'confirm', id });
  const { subtotal, tax, taxPercent, total } = db.read(`guruBills/${id}`)!;
  assert.deepEqual({ subtotal, tax, taxPercent, total }, { subtotal: 600, tax: 108, taxPercent: 18, total: 708 });
});

test('trying again never charges a student twice', async () => {
  const db = shop();
  const ids = await enroll(db, 3);
  const a = String((await run(db, { op: 'register', ids: ids.slice(0, 2) })).body.razorpayOrderId);
  assert.equal((await run(db, { op: 'register', ids: [ids[1], ids[0]] })).body.razorpayOrderId, a, 'the same students reuse the payment');
  Object.assign(orders.get(a)!, { status: 'attempted', payments: ['created'] });
  assert.equal((await run(db, { op: 'register', ids })).status, 409, 'still being confirmed');
  pay(a);
  assert.equal((await run(db, { op: 'register', ids })).status, 409, 'two were just registered');
  assert.equal(read(db, ids[0]).stage, 'registered');
  assert.equal((await run(db, { op: 'register', ids: [ids[2]] })).status, 200);
});

test('a student paid for in two windows is marked on the second bill', async () => {
  const db = shop();
  const ids = await enroll(db, 2);
  const a = String((await run(db, { op: 'register', ids: [ids[0]] })).body.razorpayOrderId);
  const b = String((await run(db, { op: 'register', ids })).body.razorpayOrderId);
  pay(a);
  pay(b);
  const r = await run(db, { op: 'sync' });
  assert.equal(r.body.registered, 2);
  assert.deepEqual([a, b].flatMap((id) => db.read(`guruBills/${id}`)!.paidTwice || []).length, 1);
});

test('a wrong amount, a strange list or a student of someone else is refused', async () => {
  const db = shop();
  const [a] = await enroll(db, 1);
  const [other] = await enroll(db, 1, 't2');
  assert.equal((await run(db, { op: 'register', ids: [] })).status, 400);
  assert.equal((await run(db, { op: 'register', ids: ['a/b'] })).status, 400);
  assert.equal((await run(db, { op: 'register', ids: Array.from({ length: 101 }, (_, i) => `s${i}`) })).status, 400);
  assert.equal((await run(db, { op: 'register', ids: [a, other] })).status, 404);
  const id = String((await run(db, { op: 'register', ids: [a] })).body.razorpayOrderId);
  orders.get(id)!.amount = 100;
  pay(id);
  await assert.rejects(run(db, { op: 'confirm', id }), /amount differs/);
  assert.equal(read(db, a).stage, 'enrolled');
});

test('a registration payment never verifies a shop order', async () => {
  const db = shop();
  const id = String((await run(db, { op: 'register', ids: await enroll(db, 1) })).body.razorpayOrderId);
  pay(id);
  const order = { userId: 't1', razorpayOrderId: id, status: 'pending', items: [{ productId: 'kitA', quantity: 5 }] };
  db.docs.set(`orders/${id}`, order);
  assert.equal((await reconcileRewards(asDb(db), id, order)).skipped, 'payment_not_verified');
});

// ── 3. Course purchase ───────────────────────────────────────────────────────

const hash = (items: Array<{ productId: string; quantity: number }>) =>
  createHash('sha256').update(items.map((i) => `${i.productId}:${i.quantity}`).sort().join('|')).digest('hex');
/** A paid shop order of kits at 2,000 each with the 50% partner code and 100 delivery. */
const kitOrder = (db: FakeFirestore, id: string, quantity: number, productId = 'kitA', ms = T0 + 1000) => {
  const items = [{ productId, quantity, name: 'Kit A', price: 2000 }];
  const subtotal = 2000 * quantity;
  db.docs.set(`orders/${id}`, { userId: 't1', orderId: 'IQ-1', razorpayOrderId: id, status: 'pending', items, createdAt: at(ms), subtotal, couponDiscount: subtotal / 2, couponCode: 'GOOD1', deliveryCharge: 100, taxAmount: 0, gstInclusive: true });
  db.docs.set(`payments/${id}`, { uid: 't1', cartHash: hash(items), amountPaise: (subtotal / 2 + 100) * 100, subtotal, partnerUid: 'p1', partnerCode: 'GOOD1', partnerSales: subtotal / 2 });
};
const link = (db: FakeFirestore, id: string, ms = T0 + 2000) =>
  linkGuruKits(asDb(db), id, db.read(`orders/${id}`)!, db.read(`payments/${id}`) as { uid: string }, at(ms));
const status = (db: FakeFirestore, id: string, s: string) => db.docs.set(`orders/${id}`, { ...db.read(`orders/${id}`), status: s });

test('only registered students get a course, and each course once', async () => {
  const db = shop();
  const [enrolled] = await enroll(db, 1);
  assert.equal((await run(db, { op: 'course', productId: 'kitA', ids: [enrolled] })).status, 409);
  const ids = await register(db, 4);
  assert.equal((await run(db, { op: 'course', productId: 'old', ids })).status, 409, 'hidden kit');
  assert.equal((await run(db, { op: 'course', productId: 'kitB', ids })).status, 409, 'more than the stock');
  assert.equal((await run(db, { op: 'course', productId: 'kitA', ids, schemeId: 'off' })).status, 409, 'scheme switched off');
  assert.equal((await run(db, { op: 'course', productId: 'kitA', ids: ids.slice(0, 3), schemeId: 's41' })).status, 409, 'too few for the scheme');
  assert.equal((await run(db, { op: 'course', productId: 'kitA', ids })).status, 200);
  assert.deepEqual(has(db, ids), [], 'choosing gives nothing before the payment');
  kitOrder(db, 'o1', 4);
  await link(db, 'o1');
  assert.deepEqual(has(db, ids), ids);
  assert.equal((await run(db, { op: 'course', productId: 'kitA', ids: [ids[0]] })).status, 409);
  assert.equal((await run(db, { op: 'course', productId: 'kitB', ids: [ids[0]] })).status, 200, 'another course is fine');
});

test('4+1 on ten paid kits: ten billed, two free, on the bill, the order, the stock and the split', async () => {
  const db = shop();
  db.docs.set('gurus/t1', { ...db.read('gurus/t1'), incentiveOn: true, incentivePercent: 10, incentiveFor: 'Junior teachers' });
  const ids = await register(db, 13);
  const p = await run(db, { op: 'course', productId: 'kitA', ids: ids.slice(0, 10), schemeId: 's41' });
  // Changing the scheme later does not touch what was chosen.
  db.docs.set('guruSchemes/s41', { name: '4+1', kind: 'free', buy: 4, free: 9, active: true });
  kitOrder(db, 'o1', 10);
  const r = await reconcileRewards(asDb(db), 'o1', db.read('orders/o1')!);
  assert.ok(r.changed.includes('guru:o1:paid'), r.changed.join());
  const bill = db.read('guruBills/o1')!;
  assert.equal(bill.no, 'KIT-0001');
  assert.deepEqual([bill.paidKits, bill.freeKits, bill.kitsToGive, bill.scheme], [10, 2, 2, '4+1']);
  assert.deepEqual([bill.subtotal, bill.discount, bill.discountPercent, bill.discountCode, bill.delivery, bill.rewards, bill.total], [20000, 10000, 50, 'GOOD1', 100, 0, 10100]);
  assert.deepEqual(bill.incentive, { percent: 10, amount: 2000, to: 'Junior teachers' });
  assert.ok(!/partnerPercent|partnerAmount|Partner One/.test(JSON.stringify(bill)), "the bill never shows the partner's share");
  const split = db.read(`guruPurchases/${p.body.id}`)!.split;
  assert.deepEqual([split.guruPercent, split.guruAmount, split.partnerPercent, split.partnerAmount, split.partnerName], [50, 10000, 15, 1500, 'Partner One']);
  assert.deepEqual(db.read('orders/o1')!.guruKit, { academy: 'Sri Academy', guru: 'Teacher', loginId: 'GURU1', productName: 'Kit A', scheme: '4+1', freeKits: 2, gift: '' });
  assert.deepEqual(db.read('products/kitA')!.inventory, { stock: 48, sku: 'A' });

  await link(db, 'o1');
  assert.equal(db.read('products/kitA')!.inventory.stock, 48, 'running it again changes nothing');

  assert.equal((await run(db, { op: 'give', id: 'o1', ids: ids.slice(10) })).status, 409, 'three for two kits');
  assert.equal((await run(db, { op: 'give', id: 'o1', ids: [ids[0]] })).status, 409, 'has the course already');
  assert.equal((await run(db, { op: 'give', id: 'o1', ids: ids.slice(10, 12) }, 't2')).status, 404);
  assert.equal((await run(db, { op: 'give', id: 'o1', ids: ids.slice(10, 12) })).status, 200);
  assert.deepEqual(has(db, ids), ids.slice(0, 12));
  assert.equal(read(db, ids[11]).courses.kitA.free, true);
  assert.equal(db.read('guruBills/o1')!.kitsToGive, 0);

  for (const s of ['cancelled', 'returned', 'refunded']) {
    status(db, 'o1', s);
    await link(db, 'o1');
    await link(db, 'o1');
    assert.deepEqual(has(db, ids), [], s);
    assert.equal(db.read('guruBills/o1')!.status, 'cancelled');
    assert.equal(db.read('products/kitA')!.inventory.stock, 50, 'the free kits go back to the stock once');
    assert.equal((await run(db, { op: 'give', id: 'o1', ids: [ids[12]] })).status, 404);
    status(db, 'o1', 'processing');
    await link(db, 'o1');
    assert.deepEqual(has(db, ids), ids.slice(0, 12), 'reopened');
    assert.equal(db.read('products/kitA')!.inventory.stock, 48);
    assert.equal(read(db, ids[11]).courses.kitA.free, true);
  }
  assert.equal(db.read('guruCounters/bills')!.course, 1);
});

test('a bulk purchase earns the gold coin', async () => {
  const db = shop();
  const ids = await register(db, 10);
  await run(db, { op: 'course', productId: 'kitA', ids, schemeId: 'coin' });
  kitOrder(db, 'o1', 10);
  await link(db, 'o1');
  const bill = db.read('guruBills/o1')!;
  assert.deepEqual([bill.gift, bill.freeKits, bill.kitsToGive], ['1 gold coin', 0, 0]);
  assert.equal(db.read('orders/o1')!.guruKit.gift, '1 gold coin');
});

test('fewer kits paid than chosen: that many students, and the scheme of that number', async () => {
  const db = shop();
  const ids = await register(db, 8);
  await run(db, { op: 'course', productId: 'kitA', ids, schemeId: 's41' });
  kitOrder(db, 'o1', 5);
  await link(db, 'o1');
  assert.equal(has(db, ids).length, 5);
  assert.equal(db.read('guruBills/o1')!.freeKits, 1);
});

test('the order is matched to the last choice made before it, and never to an old or used one', async () => {
  const db = shop();
  const ids = await register(db, 4);
  await run(db, { op: 'course', productId: 'kitA', ids: [ids[0]] }, 't1', false, at(T0 + 100));
  await run(db, { op: 'course', productId: 'kitA', ids: [ids[1]] }, 't1', false, at(T0 + 200));
  await run(db, { op: 'course', productId: 'kitA', ids: [ids[2]] }, 't1', false, at(T0 + 5000));
  kitOrder(db, 'o1', 1);
  assert.equal((await run(db, { op: 'sync' })).body.linked, 1, 'opening the portal finishes a missed one');
  assert.deepEqual(has(db, ids), [ids[1]]);
  kitOrder(db, 'late', 1, 'kitA', T0 + 5 * 86_400_000);
  assert.deepEqual(await link(db, 'late', T0 + 5 * 86_400_000), []);
  kitOrder(db, 'other', 1, 'kitB', T0 + 6000);
  assert.deepEqual(await link(db, 'other'), [], 'a kit nobody chose is an ordinary order');
});

test('a changed cart, another person or an ordinary customer changes nothing', async () => {
  const db = shop();
  const ids = await register(db, 1);
  await run(db, { op: 'course', productId: 'kitA', ids });
  kitOrder(db, 'o1', 1);
  const good = db.read('payments/o1')!;
  db.docs.set('payments/o1', { ...good, cartHash: hash([{ productId: 'cheap', quantity: 1 }]) });
  assert.deepEqual(await link(db, 'o1'), []);
  db.docs.set('payments/o1', { ...good, uid: 't2' });
  assert.deepEqual(await link(db, 'o1'), []);
  db.docs.set('payments/o1', good);
  const g = db.read('gurus/t1')!;
  db.docs.delete('gurus/t1');
  assert.deepEqual(await link(db, 'o1'), []);
  db.docs.set('gurus/t1', g);
  assert.deepEqual(has(db, ids), []);
  assert.equal((await link(db, 'o1')).length, 1);
});
