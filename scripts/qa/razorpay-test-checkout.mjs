// Razorpay TEST-mode checkout through the real create-order + verify-payment handlers.
// Only siteSettings/payment is faked (so the live UPI setting is never touched).
// Needs .env.local with rzp_test_ keys, the dev server on BASE, and the seeded shopper.
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
const require = createRequire(`${process.cwd()}/package.json`);
require('dotenv').config({ path: ['.env.local', '.env'], quiet: true });
if (!String(process.env.RAZORPAY_KEY_ID).startsWith('rzp_test_')) throw new Error('refusing: not a test key');
const admin = require('firebase-admin');
const { chromium } = createRequire('C:/Users/chala/AppData/Roaming/npm/node_modules/playwright/package.json')('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:5199';
const OUT = '.shots/rzp-test';
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => (String(url).includes('/documents/siteSettings/payment') ? new Response('{}', { status: 404 }) : realFetch(url, init));
const base = pathToFileURL(`${process.cwd()}/`);
const createOrder = (await import(new URL('api/create-order.ts', base).href)).default;
const verifyPayment = (await import(new URL('api/verify-payment.ts', base).href)).default;
const call = async (handler, body, token) => {
  let status = 0, json;
  const res = { setHeader() {}, status(c) { status = c; return this; }, json(j) { json = j; return this; }, end() { return this; } };
  await handler({ method: 'POST', body, headers: token ? { authorization: `Bearer ${token}` } : {} }, res);
  return { status, json };
};
const creds = JSON.parse(readFileSync('scripts/qa/shopper.local', 'utf8'));
const s = await (await realFetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${process.env.VITE_FIREBASE_API_KEY}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: creds.email, password: creds.password, returnSecureToken: true }),
})).json();
const sa = JSON.parse(Buffer.from(process.env.FIREBASE_ADMIN_SDK_BASE64, 'base64').toString('utf8'));
if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(sa) });
const db = admin.firestore();
const prod = (await db.collection('products').where('flags.isActive', '==', true).limit(30).get()).docs.find((d) => (d.data().stock ?? 1) > 0);

const r = await call(createOrder, { items: [{ productId: prod.id, quantity: 1 }], shippingState: 'Telangana' }, s.idToken);
console.log('create-order', r.status, r.json?.orderId || r.json?.id || r.json?.order_id, r.json?.amount, r.json?.error || '');
const orderId = r.json?.orderId || r.json?.id || r.json?.order_id;
if (r.status !== 200 || !orderId) process.exit(1);

// Signature check: a wrong signature must be refused.
const bad = await call(verifyPayment, { razorpay_order_id: orderId, razorpay_payment_id: 'pay_fake', razorpay_signature: 'bad' }, s.idToken);
console.log('verify with a wrong signature ->', bad.status, bad.json?.error || '');

const b = await chromium.launch();
const page = await b.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await page.addScriptTag({ url: 'https://checkout.razorpay.com/v1/checkout.js' });
const done = page.evaluate(({ key, orderId, amount }) => new Promise((resolve) => {
  const rz = new window.Razorpay({ key, order_id: orderId, amount, currency: 'INR', name: 'ICONOIQ test',
    prefill: { name: 'Preview Shopper', email: 'preview@example.com', contact: '9000000000' },
    handler: (resp) => resolve({ ok: true, resp }), modal: { ondismiss: () => resolve({ ok: false, dismissed: true }) } });
  rz.on('payment.failed', (e) => resolve({ ok: false, error: e.error?.description }));
  rz.open();
}), { key: process.env.VITE_RAZORPAY_KEY_ID, orderId, amount: r.json.amount });
const frame = page.frameLocator('iframe.razorpay-checkout-frame');
await page.waitForTimeout(6000);
await page.screenshot({ path: `${OUT}/1-modal.png` });
try {
  // Test mode: Netbanking > any bank opens Razorpay's mock bank page with Success / Failure.
  await frame.getByText(/^Netbanking/).first().click({ timeout: 15000 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${OUT}/2-nb.png` });
  const popupP = page.context().waitForEvent('page', { timeout: 30000 }).catch(() => null);
  await frame.getByText(/^Bank of Baroda/).first().click({ timeout: 15000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/3-bank.png` });
  const pay = frame.getByRole('button', { name: /^pay/i });
  if (await pay.count()) await pay.last().click({ timeout: 10000 }).catch(() => {});
  const popup = await popupP;
  if (popup) {
    await popup.waitForLoadState('domcontentloaded');
    await popup.waitForTimeout(2000);
    await popup.screenshot({ path: `${OUT}/3b-bank-page.png` });
    await popup.getByRole('button', { name: /success/i }).first().click({ timeout: 20000 });
  } else console.log('no bank popup opened');
} catch (e) { console.log('ui step failed:', e.message.split('\n')[0]); await page.screenshot({ path: `${OUT}/err.png` }); }
const res = await Promise.race([done, new Promise((x) => setTimeout(() => x({ ok: false, timeout: true }), 90000))]);
await page.screenshot({ path: `${OUT}/4-after.png` });
console.log('checkout result', JSON.stringify({ ok: res.ok, error: res.error, dismissed: res.dismissed, timeout: res.timeout, pay: res.resp?.razorpay_payment_id }));
if (res.ok) {
  const v = await call(verifyPayment, res.resp, s.idToken);
  console.log('verify-payment', v.status, JSON.stringify(v.json).slice(0, 200));
  const pay = await db.doc(`payments/${orderId}`).get();
  console.log('payments doc', pay.exists, pay.data()?.status, pay.data()?.amountPaise);
  await db.doc(`payments/${orderId}`).delete();
  console.log('test payment record removed');
}
await b.close();
process.exit(0);
