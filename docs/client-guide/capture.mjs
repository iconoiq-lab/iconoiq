// Takes the admin-guide screenshots and measures where each numbered marker goes.
// Needs the guide emulators + guide dev server running and seeded (see build-guide.mjs).
//   node docs/client-guide/capture.mjs [shotName ...]      (from the repo root)
// Writes docs/client-guide/shots/<name>.png and <name>.json ({ w, h, marks: [{ n, x, y, w, h, at }] }).
// Every /api/* request is blocked, so nothing here can reach a live server.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const npmRoot = execSync('npm root -g').toString().trim().replace(/\\/g, '/');
const { chromium } = createRequire(`${npmRoot}/playwright/package.json`)('playwright');

const DIR = 'docs/client-guide';
const OUT = `${DIR}/shots`;
const BASE = 'http://127.0.0.1:5191';
const creds = JSON.parse(readFileSync(`${DIR}/.guide-admin.local`, 'utf8'));
const PRODUCT = '/admin/products/WGUWBDey8IUs4YrwEQr3';
mkdirSync(OUT, { recursive: true });

// ---- locator helpers ----
const nav = (re) => (p) => p.locator('nav[aria-label="Admin"]').getByRole('link', { name: re }).first();
const text = (t, opts = {}) => (p) => p.getByText(t, { exact: true, ...opts }).first();
const btn = (re) => (p) => p.getByRole('button', { name: re }).first();
/** the label's wrapper: the label plus its input */
const field = (t) => (p) => p.getByText(t, { exact: typeof t === 'string' }).first().locator('xpath=..');
const css = (s) => (p) => p.locator(s).first();
/** the stat card around a label inside the page body */
const card = (t) => (p) => p.locator('main').getByText(t, { exact: true }).first().locator('xpath=ancestor::*[contains(@class,"rounded")][1]');

const SHOTS = [
  {
    name: 'login', path: '/admin', auth: false, vp: [1440, 900], crop: { rect: [836, 104, 488, 624] },
    marks: [
      { n: 1, loc: field('Admin email') },
      { n: 2, loc: field('Password') },
      { n: 3, loc: btn(/^sign in$/i) },
    ],
  },
  {
    name: 'dashboard', path: '/admin/dashboard', vp: [1440, 900], crop: { rect: [268, 72, 1160, 236] },
    marks: [
      { n: 1, loc: card('Total revenue'), at: 'bottom' },
      { n: 2, loc: card('Total orders'), at: 'bottom' },
      { n: 3, loc: card('Products'), at: 'bottom' },
      { n: 4, loc: card('Low stock items'), at: 'bottom' },
    ],
  },
  {
    name: 'menu', path: '/admin/dashboard', vp: [1440, 1100], crop: { rect: [0, 0, 256, 1000] },
    marks: [
      { n: 1, loc: nav(/^Products/), at: 'right' },
      { n: 2, loc: nav(/^Orders/), at: 'right' },
      { n: 3, loc: nav(/^Business partners/), at: 'right' },
      { n: 4, loc: nav(/^Dealers/), at: 'right' },
      { n: 5, loc: nav(/^Partners/), at: 'right' },
      { n: 6, loc: nav(/^Coupons/), at: 'right' },
      { n: 7, loc: nav(/^Commerce/), at: 'right' },
      { n: 8, loc: nav(/^Settings/), at: 'right' },
    ],
  },
  {
    name: 'mobile-closed', path: '/admin/dashboard', vp: [390, 760], crop: { rect: [0, 0, 390, 760] },
    marks: [{ n: 1, loc: btn(/^open menu$/i), at: 'bottom' }],
  },
  {
    name: 'mobile-open', path: '/admin/dashboard', vp: [390, 760], crop: { rect: [0, 0, 390, 760] },
    before: async (p) => { await btn(/^open menu$/i)(p).click(); await p.waitForTimeout(900); },
    marks: [],
  },
  {
    name: 'trio-menu', path: '/admin/dashboard', vp: [1440, 900], crop: { rect: [0, 290, 256, 140] },
    marks: [
      { n: 1, loc: nav(/^Business partners/), at: 'right' },
      { n: 2, loc: nav(/^Dealers/), at: 'right' },
      { n: 3, loc: nav(/^Partners/), at: 'right' },
    ],
  },
  {
    name: 'business-partners', path: '/admin/business-partners', vp: [1440, 1100], crop: { rect: [268, 80, 1160, 900] },
    marks: [
      { n: 1, loc: btn(/add partner/i), at: 'left' },
      { n: 2, loc: css('[role="tablist"], [role="radiogroup"]'), at: 'top', fallback: text('This month') },
      { n: 3, loc: (p) => p.getByText('Profit to share', { exact: true }).first().locator('xpath=ancestor::*[contains(@class,"rounded")][1]'), at: 'top' },
      { n: 4, loc: (p) => p.getByText('Padma Demo', { exact: true }).first().locator('xpath=ancestor::*[contains(@class,"rounded")][1]'), at: 'left' },
      { n: 5, loc: btn(/add expense/i), at: 'top' },
    ],
  },
  {
    name: 'dealers', path: '/admin/dealers', vp: [1440, 900], crop: { rect: [268, 80, 1160, 430] },
    marks: [
      { n: 1, loc: (p) => p.locator('main [role="group"]').filter({ has: p.getByRole('radio', { name: /^Suspended/ }) }).first(), at: 'left' },
      { n: 2, loc: text('Vidya Book House (demo)'), at: 'left' },
      { n: 3, loc: (p) => p.locator('main button').filter({ hasText: /^\s*Approve\s*$/ }).first(), at: 'bottom' },
      { n: 4, loc: css('main :is(button,a):has-text("Dealer settings")'), at: 'left' },
    ],
  },
  {
    name: 'partners-apps', path: '/admin/partners', vp: [1440, 900], crop: { rect: [268, 80, 600, 548] },
    marks: [
      { n: 1, loc: text('Mohan Demo'), at: 'left' },
      { n: 2, loc: field('Partner code'), at: 'right' },
      { n: 3, loc: btn(/^approve$/i), at: 'bottom' },
    ],
  },
  {
    name: 'partners-list', path: '/admin/partners', vp: [1440, 1300],
    before: async (p) => { await p.getByRole('tab', { name: /^Partners/ }).click(); await p.waitForTimeout(2500); },
    crop: { union: true, x: [268, 1428], pad: 24 },
    marks: [
      { n: 1, loc: (p) => p.getByRole('tab', { name: /^Partners/ }), at: 'top' },
      { n: 2, loc: text('LALI0021', { exact: false }), at: 'right' },
      { n: 3, loc: css('main :is(button,a):has-text("Manage")'), at: 'left' },
    ],
  },
  {
    name: 'products', path: '/admin/products', vp: [1440, 900], crop: { rect: [268, 80, 1160, 600] },
    marks: [
      { n: 1, loc: css('main :is(button,a):has-text("Add product")'), at: 'left' },
      { n: 2, loc: css('input[placeholder^="Search by name"]'), at: 'top' },
      { n: 3, loc: (p) => p.locator('main').getByRole('radio', { name: /^Hidden/ }).first(), at: 'bottom' },
      { n: 4, loc: (p) => p.getByText('Makara Picture Cubes', { exact: false }).first().locator('xpath=ancestor::*[contains(@class,"rounded")][1]'), at: 'left' },
    ],
  },
  {
    name: 'product-basic', path: PRODUCT, vp: [1440, 3200], crop: { union: true, x: [272, 1424], pad: 22 },
    marks: [
      { n: 1, loc: field(/^Product name/), at: 'left' },
      { n: 2, loc: field(/^Category/), at: 'left' },
      { n: 3, loc: field(/^Description/), at: 'left' },
      { n: 4, loc: (p) => p.getByText('Live in store', { exact: true }).first().locator('xpath=ancestor::*[.//button[@role="switch"]][1]'), at: 'top' },
      { n: 5, loc: btn(/^save product$/i), at: 'left' },
    ],
  },
  {
    name: 'product-media', path: PRODUCT, vp: [1440, 3200], crop: { union: true, x: [272, 1030], pad: 22 },
    marks: [
      { n: 1, loc: (p) => p.getByText('Click to upload or drag and drop').first().locator('xpath=ancestor::*[contains(@class,"border-dashed")][1]'), at: 'left' },
      { n: 2, loc: (p) => p.getByText('Cover', { exact: true }).first().locator('xpath=ancestor::*[.//img][1]'), at: 'left' },
    ],
  },
  {
    name: 'product-price', path: PRODUCT, vp: [1440, 3200], crop: { union: true, x: [272, 1030], pad: 22 },
    marks: [
      { n: 1, loc: field(/^Original price/), at: 'top' },
      { n: 2, loc: field(/^Price \(/), at: 'top' },
      { n: 3, loc: (p) => p.getByText(/^Dealer price/).first().locator('xpath=ancestor::*[contains(@class,"rounded")][1]'), at: 'left' },
      { n: 4, loc: field(/^Stock$/), at: 'left' },
    ],
  },
  {
    name: 'categories', path: '/admin/categories', vp: [1440, 1100], crop: { rect: [392, 264, 912, 410] },
    marks: [
      { n: 1, loc: css('input[placeholder="Category name"]'), at: 'top' },
      { n: 2, loc: btn(/add category/i), at: 'top' },
      { n: 3, loc: (p) => p.getByRole('switch').first(), at: 'left' },
      { n: 4, loc: btn(/^rename/i), at: 'bottom' },
      { n: 5, loc: btn(/^subcategories/i), at: 'bottom' },
    ],
  },
  {
    name: 'orders', path: '/admin/orders', vp: [1440, 900], crop: { rect: [268, 80, 1160, 480] },
    marks: [
      { n: 1, loc: css('input[placeholder^="Search by order"]'), at: 'top' },
      { n: 2, loc: (p) => p.getByRole('combobox').first(), at: 'top' },
      { n: 3, loc: text('UPI to check'), at: 'top' },
      { n: 4, loc: text('Open details'), at: 'left' },
    ],
  },
  {
    name: 'order-upi', path: '/admin/orders/upi_guidecheck', vp: [1440, 1400], crop: { union: true, x: [268, 1428], pad: 26 },
    marks: [
      { n: 1, loc: field('Amount to receive'), at: 'top' },
      { n: 2, loc: field('UTR / reference'), at: 'top' },
      { n: 3, loc: css('img[alt="Payment screenshot the customer sent"]'), at: 'right' },
      { n: 4, loc: btn(/^approve payment$/i), at: 'left' },
      { n: 5, loc: btn(/^reject$/i), at: 'right' },
    ],
  },
  {
    name: 'order-status', path: '/admin/orders/g-packed', vp: [1440, 2000], crop: { union: true, x: [268, 1428], pad: 26 },
    marks: [
      { n: 1, loc: (p) => p.getByText('Order status', { exact: true }).first().locator('xpath=following::button[@role="combobox"][1]'), at: 'top' },
      { n: 2, loc: btn(/^mark as /i), at: 'bottom' },
    ],
  },
  {
    name: 'coupons', path: '/admin/coupons', vp: [1440, 900], crop: { rect: [268, 80, 1160, 650] },
    marks: [
      { n: 1, loc: btn(/new coupon/i), at: 'left' },
      { n: 2, loc: text('FESTIVE200'), at: 'top' },
      { n: 3, loc: (p) => p.getByText('Live now', { exact: true }).nth(1), at: 'top' },
      { n: 4, loc: (p) => p.getByRole('button', { name: /edit/i }).first(), at: 'bottom' },
    ],
  },
  {
    name: 'coupon-new', path: '/admin/coupons', vp: [1440, 1300],
    before: async (p) => {
      await btn(/new coupon/i)(p).click();
      await p.waitForTimeout(800);
      await p.locator('#cf-code').fill('DIWALI15');
      await p.locator('#cf-desc').fill('15% off for Diwali');
      await p.locator('#cf-value').fill('15');
      await p.locator('#cf-min').fill('999');
      await p.waitForTimeout(300);
    },
    crop: { el: (p) => p.getByRole('dialog'), pad: 0 },
    marks: [
      { n: 1, loc: (p) => p.locator('#cf-code').locator('xpath=..'), at: 'left' },
      { n: 2, loc: field('Type'), at: 'right' },
      { n: 3, loc: (p) => p.locator('#cf-value').locator('xpath=..'), at: 'left' },
      { n: 4, loc: (p) => p.locator('#cf-min').locator('xpath=..'), at: 'top' },
      { n: 5, loc: (p) => p.locator('#cf-to').locator('xpath=..'), at: 'right' },
      { n: 6, loc: btn(/^create coupon$/i), at: 'left' },
    ],
  },
  {
    name: 'scratch-settings', path: '/admin/commerce-settings?tab=scratch', vp: [1440, 2600], crop: { union: true, x: [272, 1180], pad: 24 },
    marks: [
      { n: 1, loc: (p) => p.getByRole('tab', { name: /scratch & win/i }), at: 'top' },
      { n: 2, loc: (p) => p.getByRole('switch').first(), at: 'left' },
      { n: 3, loc: field('Minimum order (₹)'), at: 'left' },
      { n: 4, loc: field('Card expires after (days)'), at: 'right' },
      { n: 5, loc: btn(/add prize/i), at: 'right' },
      { n: 6, loc: btn(/save scratch & win/i), at: 'left' },
    ],
  },
  {
    name: 'scratch-gift', path: '/admin/commerce-settings?tab=scratch', vp: [1440, 2600], crop: { union: true, x: [272, 1180], pad: 24 },
    marks: [
      { n: 1, loc: field('Name (optional)'), at: 'left' },
      { n: 2, loc: field('WhatsApp number (optional)'), at: 'right' },
      { n: 3, loc: field('Prize'), at: 'left' },
      { n: 4, loc: field('Coupon'), at: 'left' },
      { n: 5, loc: btn(/make scratch card/i), at: 'right' },
      { n: 6, loc: css('main :is(button,a):has-text("Share on WhatsApp")'), at: 'left' },
    ],
  },
  {
    name: 'payments', path: '/admin/commerce-settings?tab=payments', vp: [1440, 900], crop: { rect: [268, 176, 920, 620] },
    marks: [
      { n: 1, loc: (p) => p.getByRole('tab', { name: /payments/i }), at: 'top' },
      { n: 2, loc: (p) => p.getByText('UPI QR (checked by hand)').first().locator('xpath=ancestor::label[1]'), at: 'right' },
      { n: 3, loc: field('UPI ID'), at: 'left' },
      { n: 4, loc: field('Name on the UPI account'), at: 'right' },
      { n: 5, loc: btn(/save payment settings/i), at: 'right' },
    ],
  },
  {
    name: 'banners', path: '/admin/banners', vp: [1440, 900], crop: { rect: [268, 80, 1160, 450] },
    marks: [
      { n: 1, loc: btn(/add banner/i), at: 'left' },
      { n: 2, loc: (p) => p.getByRole('button', { name: /edit/i }).first(), at: 'bottom' },
      { n: 3, loc: (p) => p.getByRole('button', { name: /delete|remove/i }).first(), at: 'bottom' },
    ],
  },
  {
    name: 'settings', path: '/admin/settings', vp: [1440, 900], crop: { rect: [268, 80, 920, 660] },
    marks: [
      { n: 1, loc: field('Display name'), at: 'left' },
      { n: 2, loc: field('WhatsApp number for order alerts'), at: 'left' },
      { n: 3, loc: btn(/save changes/i), at: 'left' },
    ],
  },
];

// A made-up UPI-app receipt, served for the demo order's screenshot link.
async function fakeReceipt(browser) {
  const pg = await browser.newPage({ viewport: { width: 360, height: 560 } });
  await pg.setContent(`<body style="margin:0;font-family:system-ui;background:#f4f6f8">
    <div style="padding:36px 24px;text-align:center">
      <div style="width:72px;height:72px;border-radius:50%;background:#1a9e55;color:#fff;font-size:44px;line-height:72px;margin:0 auto">&#10003;</div>
      <p style="font-size:20px;margin:18px 0 4px;color:#1d2733">Payment successful</p>
      <p style="font-size:40px;font-weight:700;margin:6px 0;color:#1d2733">&#8377;2,550</p>
      <p style="color:#5b6773;margin:0 0 26px">Paid to ICONOIQ</p>
      <div style="background:#fff;border-radius:14px;padding:16px;text-align:left;font-size:14px;color:#3c4652;line-height:1.9">
        <div>UPI transaction ID<br><b style="font-size:16px">412398765432</b></div>
        <div>To: yourshop@okaxis</div><div>23 Nov 2026, 6:11 pm</div>
      </div></div></body>`);
  const buf = await pg.screenshot();
  await pg.close();
  return buf;
}

const only = process.argv.slice(2);
const browser = await chromium.launch();
const receipt = await fakeReceipt(browser);

async function newCtx(vp, auth) {
  const ctx = await browser.newContext({ viewport: { width: vp[0], height: vp[1] }, deviceScaleFactor: 2 });
  await ctx.addInitScript(() => { try { localStorage.setItem('iconoiq-theme', 'light'); sessionStorage.setItem('appLoaded', 'true'); } catch { /* ignore */ } });
  await ctx.route('**/api/**', (r) => r.abort());
  await ctx.route('https://guide-demo.invalid/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: receipt }));
  if (auth) {
    const page = await ctx.newPage();
    await page.goto(`${BASE}/admin`, { waitUntil: 'load' });
    await page.locator('input[type="email"]').first().fill(creds.email);
    await page.locator('input[type="password"]').first().fill(creds.password);
    await page.locator('button[type="submit"]').first().click();
    await page.waitForURL(/dashboard/, { timeout: 30000 });
    await page.waitForTimeout(1500);
    await page.close();
  }
  return ctx;
}

const ctxs = new Map();
for (const s of SHOTS) {
  if (only.length && !only.includes(s.name)) continue;
  const key = `${s.vp.join('x')}-${s.auth !== false}`;
  if (!ctxs.has(key)) ctxs.set(key, await newCtx(s.vp, s.auth !== false));
  const page = await ctxs.get(key).newPage();
  if (s.auth === false) await page.context().clearCookies();
  await page.goto(`${BASE}${s.path}`, { waitUntil: 'load' });
  await page.waitForTimeout(3500);
  if (s.before) await s.before(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(0, s.vp[1] - 1);
  await page.waitForTimeout(400);
  if (s.debug) await page.screenshot({ path: `${OUT}/_debug-${s.name}.png`, fullPage: true });

  const marks = [];
  for (const m of s.marks) {
    let box = null;
    try { box = await m.loc(page).boundingBox({ timeout: 4000 }); } catch { /* missing */ }
    if (!box && m.fallback) { try { box = await m.fallback(page).boundingBox({ timeout: 2000 }); } catch { /* missing */ } }
    if (!box) { console.warn(`  ! ${s.name}: marker ${m.n} not found`); continue; }
    marks.push({ n: m.n, at: m.at || 'left', ...box });
  }
  let [cx, cy, cw, ch] = s.crop.rect || [0, 0, 0, 0];
  if (s.crop.el) {
    const b = await s.crop.el(page).boundingBox();
    const pad = s.crop.pad ?? 0;
    [cx, cy, cw, ch] = [b.x - pad, b.y - pad, b.width + 2 * pad, b.height + 2 * pad];
  } else if (s.crop.union) {
    const pad = s.crop.pad ?? 20;
    const top = Math.min(...marks.map((m) => m.y)) - pad - 10;
    const bottom = Math.max(...marks.map((m) => m.y + m.height)) + pad + 10;
    [cx, cy, cw, ch] = [s.crop.x[0], Math.max(0, top), s.crop.x[1] - s.crop.x[0], bottom - Math.max(0, top)];
  }
  const clip = { x: Math.max(0, cx), y: Math.max(0, cy), width: Math.min(cw, s.vp[0] - Math.max(0, cx)), height: ch };
  await page.screenshot({ path: `${OUT}/${s.name}.png`, clip });
  const rel = marks.map((m) => ({ n: m.n, at: m.at, x: m.x - clip.x, y: m.y - clip.y, w: m.width, h: m.height }));
  writeFileSync(`${OUT}/${s.name}.json`, JSON.stringify({ w: clip.width, h: clip.height, marks: rel }, null, 1));
  console.log(`${s.name}: ${Math.round(clip.width)}x${Math.round(clip.height)}, ${rel.length}/${s.marks.length} marks`);
  await page.close();
}
await browser.close();
