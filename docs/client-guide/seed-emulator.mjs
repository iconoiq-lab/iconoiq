// Seeds the LOCAL guide emulators (firebase.guide.json: Firestore 8280, Auth 8281,
// project demo-iconoiq) with the real catalogue plus made-up demo people, so the
// admin-guide screenshots show full screens without one real customer, partner
// or phone number, and without writing anything to the live Firebase.
//   node docs/client-guide/seed-emulator.mjs <catalogue-export.json>   (from the repo root)
// The catalogue comes from a read-only JSON export of live (products, categories,
// home content, settings); the owner's UPI ID and WhatsApp number are left out.
// Writes docs/client-guide/.guide-admin.local (git-ignored) with the demo admin login.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';

const require = createRequire(`${process.cwd()}/package.json`);
const admin = require('firebase-admin');

// ---- 1. the catalogue: a read-only JSON export of live (path in argv[2]) ----
const exportFile = process.argv[2];
if (!exportFile) throw new Error('usage: node docs/client-guide/seed-emulator.mjs <catalogue-export.json>');
const COPY = ['products', 'categories', 'banners', 'showcases', 'homeBanners', 'homeCollections', 'partnerSettings', 'siteSettings'];
const SKIP = new Set(['siteSettings/payment', 'siteSettings/adminNotification']);
const revive = (v) => {
  if (Array.isArray(v)) return v.map(revive);
  if (v && typeof v === 'object') {
    if (typeof v.__ts === 'number' && Object.keys(v).length === 1) return admin.firestore.Timestamp.fromMillis(v.__ts);
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, revive(x)]));
  }
  return v;
};
const raw = JSON.parse(readFileSync(exportFile, 'utf8'));
const catalogue = {};
for (const c of COPY) {
  catalogue[c] = Object.entries(raw[c] ?? {})
    .filter(([id]) => !SKIP.has(`${c}/${id}`))
    .map(([id, data]) => ({ id, data: () => revive(data) }));
}

// ---- 2. the emulator ----
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:8281';
const emuApp = admin.initializeApp({ projectId: 'demo-iconoiq' }, 'emu');
const db = emuApp.firestore();
db.settings({ host: '127.0.0.1:8280', ssl: false });
const auth = emuApp.auth();
const T = admin.firestore.Timestamp;
const DAY = 86_400_000;
const HOUR = 3_600_000;
const now = Date.now();
const at = (msAgo) => T.fromMillis(now - msAgo);
const iso = (msAgo) => new Date(now - msAgo).toISOString().slice(0, 10);

// clean slate
for (const c of await db.listCollections()) await db.recursiveDelete(c);
const { users: oldUsers } = await auth.listUsers(1000);
if (oldUsers.length) await auth.deleteUsers(oldUsers.map((u) => u.uid));

for (const c of COPY) for (const d of catalogue[c]) await db.doc(`${c}/${d.id}`).set(d.data());
console.log('catalogue copied:', COPY.map((c) => `${c} ${catalogue[c].length}`).join(', '));

await db.doc('siteSettings/payment').set({ mode: 'upi', upiId: 'yourshop@okaxis', payeeName: 'ICONOIQ', updatedAt: at(DAY) });
await db.doc('siteSettings/scratchWin').set({
  enabled: true, minOrder: 499, expiryDays: 30, noWinWeight: 0, enabledAt: at(10 * DAY),
  prizes: [{ points: 5, weight: 40 }, { points: 10, weight: 35 }, { points: 25, weight: 20 }, { points: 50, weight: 5 }],
});

// ---- 3. people (all made up) ----
const password = `Guide-${Math.random().toString(36).slice(2, 10)}`;
async function person(email, name, phone, extra = {}) {
  const u = await auth.createUser({ email, password, emailVerified: true, displayName: name });
  await db.doc(`users/${u.uid}`).set({ uid: u.uid, email, name, displayName: name, phone, role: 'customer', accountStatus: 'active', createdAt: at(20 * DAY), ...extra });
  return u.uid;
}
const adminUid = await person('admin@guide-demo.test', 'Shop Admin', '+919000000000', { role: 'admin' });
const customers = [
  ['anitha.demo@example.com', 'Anitha Demo', '+919000000001'],
  ['ravi.demo@example.com', 'Ravi Demo', '+919000000002'],
  ['sneha.demo@example.com', 'Sneha Demo', '+919000000003'],
];
const custUids = [];
for (const [e, n, p] of customers) custUids.push(await person(e, n, p));
const dealerUid = await person('saiart.demo@example.com', 'Suresh Demo', '+919000000011');
const dealer2Uid = await person('vidya.demo@example.com', 'Vidya Demo', '+919000000012');
const partnerUid = await person('lalitha.demo@example.com', 'Lalitha Demo', '+919000000021');
const partner2Uid = await person('mohan.demo@example.com', 'Mohan Demo', '+919000000022');

// ---- 4. orders ----
const products = catalogue.products.map((d) => ({ id: d.id, ...d.data() })).filter((p) => Number(p.price) > 0);
const image = (p) => {
  const first = p.images?.[0] ?? p.media?.images?.[0];
  return p.media?.thumbnail || (typeof first === 'string' ? first : first?.url) || p.image || '';
};
const line = (i, quantity = 1) => {
  const p = products[i % products.length];
  return { productId: p.id, name: p.name, image: image(p), price: Number(p.price), quantity };
};
const address = (name, mobile) => ({
  fullName: name, mobile, pincode: '500034', address: 'Flat 4B, Road No. 12', locality: 'Sample Colony',
  city: 'Hyderabad', state: 'Telangana', landmark: 'Near the park', addressType: 'home',
});
const history = (steps) => steps.map(([status, msAgo]) => ({ status, timestamp: at(msAgo) }));
const specs = [
  ['g-new', 'pending', 2 * HOUR, [line(0)], 0, [['pending', 2 * HOUR]]],
  ['g-processing', 'processing', 1 * DAY, [line(1, 2)], 1, [['pending', DAY], ['processing', 20 * HOUR]]],
  ['g-packed', 'packed', 2 * DAY, [line(2), line(3)], 2, [['pending', 2 * DAY], ['processing', 40 * HOUR], ['packed', 30 * HOUR]]],
  ['g-out', 'outForDelivery', 3 * DAY, [line(4)], 0, [['pending', 3 * DAY], ['packed', 50 * HOUR], ['outForDelivery', 3 * HOUR]]],
  ['g-delivered', 'delivered', 5 * DAY, [line(5), line(6)], 1, [['pending', 5 * DAY], ['outForDelivery', 2.2 * DAY], ['delivered', 2 * DAY]]],
  ['g-delivered2', 'delivered', 9 * DAY, [line(1)], 2, [['pending', 9 * DAY], ['delivered', 6 * DAY]]],
  ['g-cancelled', 'cancelled', 6 * DAY, [line(3)], 0, [['pending', 6 * DAY], ['cancelled', 5.8 * DAY]]],
  ['g-return', 'returnRequested', 7 * DAY, [line(2)], 1, [['pending', 7 * DAY], ['delivered', 3 * DAY], ['returnRequested', DAY]]],
];
let n = 0;
for (const [id, status, placedAgo, items, who, steps] of specs) {
  const subtotal = items.reduce((s, i) => s + i.price * i.quantity, 0);
  const deliveryCharge = subtotal >= 1500 ? 0 : 100;
  const [, name, phone] = customers[who];
  await db.doc(`orders/${id}`).set({
    demo: true, orderId: String(48210371 + n * 7919), userId: custUids[who], userEmail: customers[who][0], userName: name, userPhone: phone,
    items, subtotal, deliveryCharge, taxAmount: 0, discount: 0, total: subtotal + deliveryCharge,
    paymentMethod: 'UPI', paymentStatus: 'paid', razorpayOrderId: `upi_guide${n}`, razorpayPaymentId: `upi_guide${n}`,
    upiReview: { status: 'approved' },
    shippingAddress: address(name, phone.slice(3)), status,
    createdAt: at(placedAgo), updatedAt: at(steps.at(-1)[1]), lastUpdated: at(steps.at(-1)[1]), statusHistory: history(steps),
    ...(status === 'delivered' ? { deliveredAt: at(steps.at(-1)[1]) } : {}),
    ...(status === 'returnRequested' ? { returnReason: 'Box arrived damaged', returnRequestedAt: at(DAY), returnStatus: 'pending', deliveredAt: at(3 * DAY) } : {}),
    ...(status === 'cancelled' ? { cancellationReason: 'Ordered by mistake', cancelledAt: at(5.8 * DAY), cancelledBy: 'user' } : {}),
  });
  await db.doc(`manualPayments/upi_guide${n}`).set({ status: 'approved', amountPaise: (subtotal + deliveryCharge) * 100, upiId: 'yourshop@okaxis', utr: `41234567${String(1000 + n)}`, orderId: id, userId: custUids[who] });
  n++;
}
// a UPI order waiting for the owner's check
{
  const items = [line(0), line(4)];
  const subtotal = items.reduce((s, i) => s + i.price * i.quantity, 0);
  const total = subtotal + (subtotal >= 1500 ? 0 : 100);
  await db.doc('orders/upi_guidecheck').set({
    demo: true, orderId: '48299001', userId: custUids[2], userEmail: customers[2][0], userName: 'Sneha Demo', userPhone: '+919000000003',
    items, subtotal, deliveryCharge: total - subtotal, taxAmount: 0, discount: 0, total,
    paymentMethod: 'UPI', paymentStatus: 'pending', razorpayOrderId: 'upi_guidecheck', status: 'pending',
    shippingAddress: address('Sneha Demo', '9000000003'), createdAt: at(40 * 60_000), updatedAt: at(30 * 60_000), lastUpdated: at(30 * 60_000),
    statusHistory: history([['pending', 40 * 60_000]]),
  });
  await db.doc('manualPayments/upi_guidecheck').set({
    status: 'submitted', amountPaise: total * 100, upiId: 'yourshop@okaxis', utr: '412398765432',
    screenshotUrl: 'https://guide-demo.invalid/upi-screenshot.png', submittedAt: at(30 * 60_000), orderId: 'upi_guidecheck', userId: custUids[2],
  });
}
// a dealer order (dealer price)
{
  const items = [line(0, 20), line(2, 30)];
  const regular = items.reduce((s, i) => s + i.price * i.quantity, 0);
  const subtotal = Math.round(regular * 0.6);
  await db.doc('orders/g-dealer').set({
    demo: true, orderId: '48299017', userId: dealerUid, userEmail: 'saiart.demo@example.com', userName: 'Sri Sai Art Store (demo)', userPhone: '+919000000011',
    items: items.map((i) => ({ ...i, price: Math.round(i.price * 0.6) })), subtotal, deliveryCharge: 0, taxAmount: 0, discount: 0, total: subtotal,
    pricing: 'dealer', paymentMethod: 'UPI', paymentStatus: 'paid', razorpayOrderId: 'upi_guidedealer', upiReview: { status: 'approved' },
    shippingAddress: address('Suresh Demo', '9000000011'), status: 'delivered', deliveredAt: at(4 * DAY),
    createdAt: at(8 * DAY), updatedAt: at(4 * DAY), lastUpdated: at(4 * DAY), statusHistory: history([['pending', 8 * DAY], ['delivered', 4 * DAY]]),
  });
}
console.log('orders seeded');

// ---- 5. dealers, academy partners, business partners ----
await db.doc(`dealers/${dealerUid}`).set({
  uid: dealerUid, status: 'approved', businessName: 'Sri Sai Art Store (demo)', businessType: 'retail', contactName: 'Suresh Demo',
  phone: '+91 90000 00011', city: 'Vijayawada', state: 'Andhra Pradesh', gstin: '', message: 'We sell craft and pooja items.',
  appliedAt: at(15 * DAY), reviewedAt: at(14 * DAY), approvedAt: at(14 * DAY), updatedAt: at(14 * DAY),
});
await db.doc(`dealers/${dealer2Uid}`).set({
  uid: dealer2Uid, status: 'pending', businessName: 'Vidya Book House (demo)', businessType: 'retail', contactName: 'Vidya Demo',
  phone: '+91 90000 00012', city: 'Warangal', state: 'Telangana', gstin: '', message: 'Want to stock your charts and books.',
  appliedAt: at(5 * HOUR), updatedAt: at(5 * HOUR),
});
await db.doc(`partners/${partnerUid}`).set({
  uid: partnerUid, status: 'approved', name: 'Lalitha Demo', business: 'Natya Dance Academy (demo)', phone: '+91 90000 00021',
  city: 'Hyderabad', state: 'Telangana', code: 'LALI0021', tier: 'silver', appliedAt: at(20 * DAY), approvedAt: at(19 * DAY), reviewedAt: at(19 * DAY),
  unitsSold: 14, earnedTotal: 1890, familySavings: 0, silverGrams: 1, perksUnlocked: ['catalogue', 'photos', 'pamphlets'], updatedAt: at(DAY),
});
await db.doc(`partnerPrivate/${partnerUid}`).set({ lifetimeSales: 12600, unlockedSales: 9800, reviewPending: 0 });
await db.doc('partnerCodes/LALI0021').set({ uid: partnerUid, active: true, updatedAt: at(19 * DAY) });
await db.doc(`partners/${partner2Uid}`).set({
  uid: partner2Uid, status: 'pending', name: 'Mohan Demo', business: 'Mohan Music Classes (demo)', phone: '+91 90000 00022',
  city: 'Guntur', state: 'Andhra Pradesh', appliedAt: at(3 * HOUR), updatedAt: at(3 * HOUR),
});
await db.collection('businessPartners').add({ name: 'Padma Demo', phone: '+91 90000 00031', role: 'Founder', sharePercent: 60, photoUrl: '', createdAt: at(30 * DAY), updatedAt: at(30 * DAY) });
await db.collection('businessPartners').add({ name: 'Kiran Demo', phone: '+91 90000 00032', role: 'Co-owner', sharePercent: 40, photoUrl: '', createdAt: at(29 * DAY), updatedAt: at(29 * DAY) });
for (const e of [
  { kind: 'income', source: 'dealers', amount: 18000, date: iso(3 * DAY), note: 'Shop counter sale to a dealer' },
  { kind: 'income', source: 'other', amount: 50000, date: iso(6 * DAY), note: 'Capital added' },
  { kind: 'expense', category: 'Rent', amount: 8000, date: iso(2 * DAY), note: 'Godown rent' },
  { kind: 'expense', category: 'Ads and marketing', amount: 3000, date: iso(4 * DAY), note: 'Instagram ads' },
]) await db.collection('businessLedger').add({ ...e, createdAt: at(DAY) });

// ---- 6. coupons, gift scratch cards ----
await db.collection('coupons').doc('welcome10').set({
  code: 'WELCOME10', description: '10% off your first order', type: 'percent', value: 10, minOrderValue: 999, maxDiscount: 300,
  maxUses: 0, usedCount: 3, perUserLimit: 1, active: true, showInBanner: true, applicableCategories: [], firstOrderOnly: true,
  validFrom: at(10 * DAY), validTo: T.fromMillis(now + 50 * DAY), createdAt: at(10 * DAY), updatedAt: at(10 * DAY),
});
await db.collection('coupons').doc('festive200').set({
  code: 'FESTIVE200', description: 'Rs 200 off above Rs 2,000', type: 'fixed', value: 200, minOrderValue: 2000,
  maxUses: 100, usedCount: 12, perUserLimit: 1, active: true, showInBanner: false, applicableCategories: [],
  validFrom: at(5 * DAY), validTo: T.fromMillis(now + 20 * DAY), createdAt: at(5 * DAY), updatedAt: at(5 * DAY),
});
await db.doc('giftScratchCards/demoGuideCard1').set({
  recipientName: 'Anitha', prizeType: 'coupon', couponCode: 'WELCOME10', couponHeadline: '10% off', couponTerms: 'On orders above Rs 999',
  prizeText: '', message: 'Thank you for visiting our stall!', status: 'active', createdBy: adminUid, createdAt: at(2 * DAY), scratchedAt: at(DAY),
});
await db.doc('giftScratchCards/demoGuideCard2').set({
  recipientName: 'Ravi', prizeType: 'text', couponCode: '', couponHeadline: '', couponTerms: '',
  prizeText: 'Free bookmark with your next order', message: '', status: 'active', createdBy: adminUid, createdAt: at(3 * HOUR), scratchedAt: null,
});

writeFileSync('docs/client-guide/.guide-admin.local', JSON.stringify({ email: 'admin@guide-demo.test', password }, null, 2));
console.log('done: demo admin login in docs/client-guide/.guide-admin.local');
process.exit(0);
