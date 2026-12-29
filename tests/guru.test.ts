import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import admin from 'firebase-admin';
import { FakeFirestore } from './helpers/fakeFirestore.ts';
import { guruPortal, linkGuruKits, reconcileRewards } from '../api/notify-order.ts';
import { guruPurchases } from '../src/lib/guruTotals.ts';
import { checkGuruProfile, checkGuruStudent, guruAdmissionFee, guruPhone, planGuruKits } from '../src/lib/guru.ts';

const asDb = (db: FakeFirestore) => db as unknown as Parameters<typeof guruPortal>[0];
const at = (ms: number) => admin.firestore.Timestamp.fromMillis(ms);
const T0 = Date.UTC(2026, 11, 29);
const NOW = at(T0);
const input = { name: 'Asha Rao', age: '9', parentPhone: '+91 91234 56780', parentEmail: 'Parent@Example.com', guruName: 'Lakshmi Devi', productId: 'kitA' };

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

const shop = () => {
  const db = new FakeFirestore();
  db.docs.set('gurus/t1', { uid: 't1', name: 'Teacher', academy: 'A' });
  db.docs.set('gurus/t2', { uid: 't2', name: 'Other', academy: 'B' });
  db.docs.set('products/kitA', { name: 'Kit A', flags: { isActive: true } });
  db.docs.set('products/kitB', { name: 'Kit B', flags: { isActive: true } });
  db.docs.set('products/old', { name: 'Old', flags: { isActive: false } });
  return db;
};
const run = (db: FakeFirestore, body: Record<string, unknown>, uid = 't1', isAdmin = false, now = NOW) => guruPortal(asDb(db), uid, isAdmin, body, now);
const students = (db: FakeFirestore) => [...db.docs.keys()].filter((k) => k.startsWith('guruStudents/'));

test('the form is cleaned and every wrong field is named', () => {
  const ok = checkGuruStudent(input);
  assert.deepEqual(ok.errors, {});
  assert.deepEqual(ok.value, { name: 'Asha Rao', age: 9, parentPhone: '9123456780', parentEmail: 'parent@example.com', guruName: 'Lakshmi Devi', productId: 'kitA' });
  assert.deepEqual(Object.keys(checkGuruStudent({}).errors).sort(), ['age', 'guruName', 'name', 'parentEmail', 'parentPhone', 'productId']);
  assert.ok(checkGuruStudent({ ...input, guruName: ' ' }).errors.guruName);
  for (const age of ['', '1', '100', '7.5', 'nine']) assert.ok(checkGuruStudent({ ...input, age }).errors.age, `age ${age}`);
  assert.equal(guruPhone('09123456780'), '9123456780');
  assert.equal(guruPhone('9123456789'), '9123456789');
  assert.equal(guruPhone('12345'), '');
  assert.deepEqual(checkGuruProfile({ name: 'Te', academy: 'Ac', phone: '9123456780', city: 'Hy' }).errors, {});
  assert.ok(checkGuruProfile({ partnerCode: 'a!' }).errors.partnerCode);
});

test('the fee is 190 unless the shop saved a sensible amount', () => {
  assert.equal(guruAdmissionFee(undefined), 190);
  assert.equal(guruAdmissionFee(0), 190);
  assert.equal(guruAdmissionFee(-5), 190);
  assert.equal(guruAdmissionFee('250'), 250);
});

test('a student is added only after Razorpay says the admission fee is paid', async () => {
  const db = shop();
  const start = await run(db, { op: 'admission', input });
  assert.equal(start.status, 200);
  assert.equal(start.body.amount, 19000);
  const id = String(start.body.razorpayOrderId);
  assert.equal(orders.get(id)!.amount, 19000);
  assert.equal(orders.get(id)!.notes.rw_uid, undefined, 'the fee must never become a shop payment');
  assert.deepEqual(students(db), []);

  assert.equal((await run(db, { op: 'confirm', id })).body.state, 'unpaid');
  Object.assign(orders.get(id)!, { status: 'attempted', payments: ['created'] });
  assert.equal((await run(db, { op: 'confirm', id })).body.state, 'waiting');
  orders.get(id)!.payments = ['failed'];
  assert.equal((await run(db, { op: 'confirm', id })).body.state, 'unpaid');
  assert.deepEqual(students(db), []);

  pay(id);
  assert.equal((await run(db, { op: 'confirm', id }, 't2')).status, 404, "someone else's payment");
  assert.equal((await run(db, { op: 'confirm', id })).body.state, 'paid');
  assert.equal((await run(db, { op: 'confirm', id })).body.state, 'paid');
  assert.deepEqual(students(db), [`guruStudents/${id}`]);
  const s = db.read(`guruStudents/${id}`)!;
  assert.equal(s.uid, 't1');
  assert.equal(s.productName, 'Kit A');
  assert.equal(s.admissionFee, 190);
  assert.equal(s.kitStatus, 'pending');
  assert.equal(db.read(`payments/${id}`), undefined);
});

test('a fee order never verifies a shop order', async () => {
  const db = shop();
  const id = String((await run(db, { op: 'admission', input })).body.razorpayOrderId);
  pay(id);
  const order = { userId: 't1', razorpayOrderId: id, status: 'pending', items: [{ productId: 'kitA', quantity: 5 }] };
  db.docs.set(`orders/${id}`, order);
  assert.equal((await reconcileRewards(asDb(db), id, order)).skipped, 'payment_not_verified');
  assert.equal(db.read(`payments/${id}`), undefined);
});

test('an amount that differs from the fee admits nobody', async () => {
  const db = shop();
  const id = String((await run(db, { op: 'admission', input })).body.razorpayOrderId);
  orders.get(id)!.amount = 100;
  pay(id);
  await assert.rejects(run(db, { op: 'confirm', id }), /amount differs/);
  assert.deepEqual(students(db), []);
});

test('starting is refused without details, for a hidden kit, or for a student already there', async () => {
  const db = shop();
  assert.equal((await run(db, { op: 'admission', input }, 'nobody')).status, 409);
  assert.equal((await run(db, { op: 'admission', input: { ...input, productId: 'old' } })).status, 400);
  assert.equal((await run(db, { op: 'admission', input: { ...input, guruName: '' } })).status, 400);
  const id = String((await run(db, { op: 'admission', input })).body.razorpayOrderId);
  pay(id);
  await run(db, { op: 'confirm', id });
  assert.equal((await run(db, { op: 'admission', input: { ...input, name: 'asha  rao' } })).status, 409);
  assert.equal((await run(db, { op: 'admission', input: { ...input, productId: 'kitB' } })).status, 200, 'another course is fine');
});

test('trying the same student again reuses the payment and never charges twice', async () => {
  const db = shop();
  const a = await run(db, { op: 'admission', input });
  const b = await run(db, { op: 'admission', input: { ...input, age: '10' } });
  assert.equal(b.body.razorpayOrderId, a.body.razorpayOrderId);
  assert.equal(orders.size, 1);
  const id = String(a.body.razorpayOrderId);
  Object.assign(orders.get(id)!, { status: 'attempted', payments: ['created'] });
  assert.equal((await run(db, { op: 'admission', input })).status, 409);
  pay(id);
  const c = await run(db, { op: 'admission', input });
  assert.equal(c.body.admitted, true);
  assert.equal(db.read(`guruStudents/${id}`)!.age, 10);
  assert.equal(orders.size, 1);
});

test('opening the portal finishes a payment whose window was closed, and expires old unpaid ones', async () => {
  const db = shop();
  const a = String((await run(db, { op: 'admission', input })).body.razorpayOrderId);
  const b = String((await run(db, { op: 'admission', input: { ...input, name: 'Ravi' } })).body.razorpayOrderId);
  pay(a);
  const r = await run(db, { op: 'sync' }, 't1', false, at(T0 + 4 * 86_400_000));
  assert.equal(r.body.admitted, 1);
  assert.deepEqual(students(db), [`guruStudents/${a}`]);
  assert.equal(db.read(`guruAdmissions/${b}`)!.status, 'expired');
});

test('a teacher corrects their own student; the course only while the kit is unpaid', async () => {
  const db = shop();
  const id = String((await run(db, { op: 'admission', input })).body.razorpayOrderId);
  pay(id);
  await run(db, { op: 'confirm', id });
  assert.equal((await run(db, { op: 'edit', id, input }, 't2')).status, 404);
  assert.equal((await run(db, { op: 'edit', id, input: { ...input, name: 'Asha R', productId: 'kitB' } })).status, 200);
  assert.equal(db.read(`guruStudents/${id}`)!.productName, 'Kit B');
  db.docs.set(`guruStudents/${id}`, { ...db.read(`guruStudents/${id}`), kitStatus: 'paid', kitOrderId: 'o1' });
  assert.equal((await run(db, { op: 'edit', id, input })).status, 409);
  assert.equal((await run(db, { op: 'edit', id, input: { ...input, productId: 'kitB', age: 11 } })).status, 200);
  assert.equal(db.read(`guruStudents/${id}`)!.admissionFee, 190);
  assert.equal((await run(db, { op: 'remove', id })).status, 403);
  assert.equal((await run(db, { op: 'remove', id }, 'boss', true)).status, 409);
  db.docs.set(`guruStudents/${id}`, { ...db.read(`guruStudents/${id}`), kitStatus: 'pending' });
  assert.equal((await run(db, { op: 'remove', id }, 'boss', true)).status, 200);
  assert.equal(db.read(`guruStudents/${id}`)!.status, 'removed');
});

test('the profile checks the partner code', async () => {
  const db = shop();
  const p = { name: 'Lakshmi', academy: 'Sri Academy', phone: '9123456780', city: 'Hyderabad' };
  assert.equal((await run(db, { op: 'profile', input: { ...p, partnerCode: 'NOPE1' } }, 'new')).status, 400);
  db.docs.set('partnerCodes/GOOD1', { uid: 'p1', active: true, customerPercent: 50 });
  db.docs.set('partnerCodes/OFF01', { uid: 'p2', active: false });
  assert.equal((await run(db, { op: 'profile', input: { ...p, partnerCode: 'off01' } }, 'new')).status, 400);
  assert.equal((await run(db, { op: 'profile', input: { ...p, partnerCode: ' good1 ' } }, 'new')).status, 200);
  assert.equal(db.read('gurus/new')!.partnerCode, 'GOOD1');
});

// ── Course kit fees ──────────────────────────────────────────────────────────

const hash = (items: Array<{ productId: string; quantity: number }>) =>
  createHash('sha256').update(items.map((i) => `${i.productId}:${i.quantity}`).sort().join('|')).digest('hex');
const student = (db: FakeFirestore, id: string, productId: string, ms: number, extra: Record<string, unknown> = {}) =>
  db.docs.set(`guruStudents/${id}`, { uid: 't1', status: 'active', productId, kitStatus: 'pending', kitOrderId: null, createdAt: at(ms), ...extra });
const kitOrder = (db: FakeFirestore, id: string, items: Array<{ productId: string; quantity: number }>, extra: Record<string, unknown> = {}) => {
  db.docs.set(`orders/${id}`, { userId: 't1', razorpayOrderId: id, status: 'pending', items, createdAt: at(T0 + 1000), ...extra });
  db.docs.set(`payments/${id}`, { uid: 't1', cartHash: hash(items), amountPaise: 90000 });
};
const link = (db: FakeFirestore, id: string) =>
  linkGuruKits(asDb(db), id, db.read(`orders/${id}`)!, db.read(`payments/${id}`) as { uid: string; cartHash?: string }, at(T0 + 2000));
const paid = (db: FakeFirestore) => students(db).filter((k) => db.read(k)!.kitStatus === 'paid').map((k) => k.split('/')[1]).sort();

test('an order pays for the ticked students, never more than the quantity bought', async () => {
  const db = shop();
  student(db, 's1', 'kitA', T0);
  student(db, 's2', 'kitA', T0 + 1);
  student(db, 's3', 'kitA', T0 + 2);
  student(db, 's4', 'kitB', T0 + 3);
  student(db, 'x1', 'kitA', T0, { uid: 't2' });
  kitOrder(db, 'o1', [{ productId: 'kitA', quantity: 1 }], { guruStudentIds: ['s3', 's2', 's4', 'x1'] });
  await link(db, 'o1');
  assert.deepEqual(paid(db), ['s2']);
  await link(db, 'o1');
  assert.deepEqual(paid(db), ['s2'], 'running it again adds nobody');
});

test('kits bought straight from the shop go to the longest-waiting students registered before', async () => {
  const db = shop();
  student(db, 's2', 'kitA', T0 + 1);
  student(db, 's1', 'kitA', T0);
  student(db, 'later', 'kitA', T0 + 5000);
  kitOrder(db, 'o1', [{ productId: 'kitA', quantity: 5 }]);
  const r = await run(db, { op: 'sync' });
  assert.equal(r.body.linked, 2);
  assert.deepEqual(paid(db), ['s1', 's2']);
  await run(db, { op: 'sync' });
  assert.deepEqual(paid(db), ['s1', 's2'], 'a student registered later is not covered');
});

test('a cancelled order puts the kits back to pending, a reopened one covers the same students', async () => {
  const db = shop();
  student(db, 's1', 'kitA', T0);
  student(db, 's2', 'kitA', T0 + 1);
  kitOrder(db, 'o1', [{ productId: 'kitA', quantity: 1 }], { guruStudentIds: ['s2'] });
  await link(db, 'o1');
  for (const status of ['cancelled', 'returned', 'refunded']) {
    db.docs.set('orders/o1', { ...db.read('orders/o1'), status });
    await link(db, 'o1');
    assert.deepEqual(paid(db), [], status);
    db.docs.set('orders/o1', { ...db.read('orders/o1'), status: 'processing' });
    await link(db, 'o1');
    assert.deepEqual(paid(db), ['s2']);
  }
});

test('a changed cart, another person or an ordinary customer changes nothing', async () => {
  const db = shop();
  student(db, 's1', 'kitA', T0);
  kitOrder(db, 'o1', [{ productId: 'kitA', quantity: 1 }], { guruStudentIds: ['s1'] });
  db.docs.set('payments/o1', { uid: 't1', cartHash: hash([{ productId: 'cheap', quantity: 1 }]) });
  assert.deepEqual(await link(db, 'o1'), []);
  db.docs.set('payments/o1', { uid: 't2', cartHash: hash([{ productId: 'kitA', quantity: 1 }]) });
  assert.deepEqual(await link(db, 'o1'), []);
  db.docs.delete('gurus/t1');
  db.docs.set('payments/o1', { uid: 't1', cartHash: hash([{ productId: 'kitA', quantity: 1 }]) });
  assert.deepEqual(await link(db, 'o1'), []);
  assert.deepEqual(paid(db), []);
});

test('the normal reward sync of a paid order links its kits', async () => {
  const db = shop();
  student(db, 's1', 'kitA', T0);
  kitOrder(db, 'o1', [{ productId: 'kitA', quantity: 1 }], { guruStudentIds: ['s1'] });
  const r = await reconcileRewards(asDb(db), 'o1', db.read('orders/o1')!);
  assert.ok(r.changed.includes('guru:s1:paid'), r.changed.join());
  assert.equal(db.read('guruStudents/s1')!.kitOrderId, 'o1');
});

test('planGuruKits counts what the order already covers', () => {
  const s = (id: string, kitStatus = 'pending', kitOrderId: string | null = null) => ({ id, productId: 'k', kitStatus, kitOrderId, createdAtMs: 1 });
  assert.deepEqual(planGuruKits([s('a', 'paid', 'o'), s('b')], [{ productId: 'k', quantity: 1 }], 'o', ['a', 'b'], 9), []);
  assert.deepEqual(planGuruKits([s('a', 'paid', 'other'), s('b')], [{ productId: 'k', quantity: 1 }], 'o', ['a', 'b'], 9), ['b']);
});

test('a teacher\'s purchases count paid orders that were kept', () => {
  const m = guruPurchases([
    { userId: 't1', status: 'delivered', paymentStatus: 'paid', total: 900 },
    { userId: 't1', status: 'pending', paymentStatus: 'paid', total: 100 },
    { userId: 't1', status: 'cancelled', paymentStatus: 'paid', total: 500 },
    { userId: 't1', status: 'pending', paymentStatus: 'pending', total: 700 },
    { userId: 't2', status: 'delivered', paymentStatus: 'paid', total: 50 },
  ]);
  assert.deepEqual(m.get('t1'), { orders: 2, total: 1000 });
  assert.deepEqual(m.get('t2'), { orders: 1, total: 50 });
});
