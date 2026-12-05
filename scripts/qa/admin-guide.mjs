// Admin guide PDF: screenshots of the admin pages with numbered markers on the
// buttons that matter, then one simple PDF (few words, mostly pictures).
// Needs the dev server (BASE) and the temporary admin from ui-fixtures.mjs seed.
//   node scripts/qa/admin-guide.mjs discover   -> .shots/guide/raw/*.png + *.json (visible controls)
//   node scripts/qa/admin-guide.mjs build      -> .shots/guide/*.png and docs/ICONOIQ-Admin-Guide.pdf
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire('C:/Users/chala/AppData/Roaming/npm/node_modules/playwright/package.json')('playwright');
import { GUIDE } from './admin-guide.pages.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:5199';
const MODE = process.argv[2] || 'discover';
const ONLY = process.argv[3];
const OUT = '.shots/guide';
mkdirSync(`${OUT}/raw`, { recursive: true });
const creds = JSON.parse(readFileSync('scripts/qa/admin.local', 'utf8'));

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5, colorScheme: 'light' });
await ctx.addInitScript(() => { try { localStorage.setItem('theme', 'light'); } catch {} });
const page = await ctx.newPage();

// The login page is a guide page too: shoot it before signing in.
const loginStep = GUIDE.find((g) => g.path === '/admin');
async function shoot(g) {
  await page.goto(`${BASE}${g.path}`, { waitUntil: 'load' });
  await page.waitForFunction(() => document.body.innerText.length > 150 && !document.querySelector('[aria-busy="true"]'), null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(g.wait ?? 2500);
  for (const act of g.before || []) {
    const loc = locate(act);
    await loc.click({ timeout: 8000 }).catch((e) => console.log(`  ${g.id}: could not click ${JSON.stringify(act)}: ${e.message.split('\n')[0]}`));
    await page.waitForTimeout(1500);
  }
  if (g.scroll) { await page.mouse.wheel(0, g.scroll); await page.waitForTimeout(1200); }
  if (MODE === 'discover') {
    await page.screenshot({ path: `${OUT}/raw/${g.id}.png` });
    const items = await page.evaluate(() => [...document.querySelectorAll('button, a, [role=tab], h1, h2, h3, input, select, textarea, label')]
      .map((el) => { const r = el.getBoundingClientRect(); return { tag: el.tagName.toLowerCase(), text: (el.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.name || '').trim().replace(/\s+/g, ' ').slice(0, 50), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; })
      .filter((i) => i.w > 0 && i.h > 0 && i.y < 900 && i.y + i.h > 0 && i.x < 1440 && i.text));
    writeFileSync(`${OUT}/raw/${g.id}.json`, JSON.stringify(items, null, 0).replace(/},{/g, '},\n{'));
    console.log(`${g.id}: ${items.length} controls`);
    return;
  }
  const boxes = [];
  for (const [i, t] of (g.marks || []).entries()) {
    const loc = locate(t);
    const box = await loc.boundingBox({ timeout: 6000 }).catch(() => null);
    if (!box) { console.log(`  ${g.id}: mark ${i + 1} not found ${JSON.stringify(t)}`); continue; }
    boxes.push({ ...box, n: i + 1 });
  }
  await page.evaluate((boxes) => {
    document.querySelectorAll('.guide-mark').forEach((e) => e.remove());
    for (const bx of boxes) {
      const ring = document.createElement('div');
      ring.className = 'guide-mark';
      Object.assign(ring.style, { position: 'fixed', left: `${bx.x - 5}px`, top: `${bx.y - 5}px`, width: `${bx.width + 10}px`, height: `${bx.height + 10}px`, border: '3px solid #e11d48', borderRadius: '10px', zIndex: 2147483646, pointerEvents: 'none', boxShadow: '0 0 0 4px rgba(225,29,72,.18)' });
      const dot = document.createElement('div');
      dot.className = 'guide-mark';
      dot.textContent = String(bx.n);
      const left = Math.max(4, bx.x - 20), top = Math.max(4, bx.y - 20);
      Object.assign(dot.style, { position: 'fixed', left: `${left}px`, top: `${top}px`, width: '30px', height: '30px', borderRadius: '50%', background: '#e11d48', color: '#fff', font: '700 17px/30px system-ui, sans-serif', textAlign: 'center', zIndex: 2147483647, pointerEvents: 'none', boxShadow: '0 2px 6px rgba(0,0,0,.35)' });
      document.body.append(ring, dot);
    }
  }, boxes);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/${g.id}.jpg`, type: 'jpeg', quality: 82, ...(g.path === '/admin' ? {} : { clip: { x: 256, y: 0, width: 1184, height: 900 } }) });
  console.log(`${g.id}: ${boxes.length}/${(g.marks || []).length} marks`);
}

function locate(t) {
  if (typeof t === 'string') return page.getByText(t, { exact: true }).first();
  if (t.role) return page.getByRole(t.role, { name: t.name, exact: t.exact ?? false }).nth(t.nth ?? 0);
  if (t.label) return page.getByLabel(t.label, { exact: t.exact ?? false }).first();
  if (t.css) return page.locator(t.css).nth(t.nth ?? 0);
  return page.getByText(t.text, { exact: t.exact ?? false }).nth(t.nth ?? 0);
}

const list = GUIDE.filter((g) => !ONLY || ONLY.split(',').includes(g.id));
if (loginStep && list.includes(loginStep)) await shoot(loginStep);
// Sign in once.
await page.goto(`${BASE}/admin`, { waitUntil: 'load' });
await page.locator('input[type="email"]').first().fill(creds.email);
await page.locator('input[type="password"]').first().fill(creds.password);
await page.locator('button[type="submit"]').first().click();
await page.waitForURL(/dashboard/, { timeout: 30000 }).catch(() => console.log('login did not redirect'));
await page.waitForTimeout(2500);
for (const g of list) if (g !== loginStep) await shoot(g);
await b.close();

if (MODE === 'build' && !ONLY) {
  const { buildPdf } = await import('./admin-guide-pdf.mjs');
  await buildPdf(GUIDE, OUT);
}
