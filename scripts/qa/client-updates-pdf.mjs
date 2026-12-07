// Client presentation of the voice-note round (Dec 2026): one page per ask, mostly pictures.
// Pictures come from the real-user test run (.shots/round2, .shots/round) and .shots/pdf crops.
// Nothing raw (URLs, IDs) is printed. Run: node scripts/qa/client-updates-pdf.mjs [--preview]
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(`${process.cwd()}/package.json`);
const { chromium } = createRequire('C:/Users/chala/AppData/Roaming/npm/node_modules/playwright/package.json')('playwright');
const sharp = (() => { try { return require('sharp'); } catch { return null; } })();

const OUT_DIR = 'docs/client-presentation';
const PDF = `${OUT_DIR}/ICONOIQ-New-Features.pdf`;
const C = { ink: '#2b1a12', paper: '#f8f2e8', band: '#794120', stone: '#e1d2bc', gold: '#d9a75a', ok: '#2f7d4f' };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const b64 = (p) => `data:image/${p.endsWith('.png') ? 'png' : 'jpeg'};base64,${readFileSync(p).toString('base64')}`;
const R2 = '.shots/round2', R1 = '.shots/round', P = '.shots/pdf';

// phone shot cropped to the top (tall pages)
async function phone(p, cut = 860) {
  if (!sharp) return b64(p);
  const m = await sharp(p).metadata();
  const buf = await sharp(p).extract({ left: 0, top: 0, width: m.width, height: Math.min(cut, m.height) }).png().toBuffer();
  return `data:image/png;base64,${buf.toString('base64')}`;
}
const ph = async (p, cap) => `<figure class="ph"><img src="${await phone(p)}" alt=""><figcaption>${esc(cap)}</figcaption></figure>`;
const wide = (p, cap, cls = '') => `<figure class="wd ${cls}"><img src="${b64(p)}" alt="">${cap ? `<figcaption>${esc(cap)}</figcaption>` : ''}</figure>`;
const steps = (arr) => `<ol class="how">${arr.map((s, i) => `<li><b>${i + 1}</b><span>${esc(s)}</span></li>`).join('')}</ol>`;

const PAGES = [
  { t: 'Play & Win on the home page', s: 'Its own block on the home page, like the big food apps.', body: async () => `
      ${wide(`${P}/home-band-1440.png`, 'Computer', 'band')}
      <div class="row">${wide(`${P}/home-band-390.png`, 'Phone', 'mob')}${wide(`${P}/pw-settings.png`, 'Admin: switch it on and pick the games', 'adm')}</div>`,
    how: ['Admin > Commerce > Play & Win: switch it on.', 'The block shows on the home page at once.'] },
  { t: 'Three games, with your products', s: 'Spin the wheel, the Lucky Temple slot and a scratch card.', body: async () => `<div class="row">
      ${await ph(`${R2}/play-390.png`, 'Pick a game')}${await ph(`${R2}/slot-390.png`, 'Slot reels show your product pictures')}${await ph(`${R2}/win-390.png`, 'The prize')}</div>`,
    how: ['The customer picks one game.', 'Every game draws from the prizes you set.'] },
  { t: '2 free games every day', s: 'Then a friendly message on the 3rd try.', body: async () => `<div class="row">
      ${await ph(`${R2}/free1-390.png`, 'Free game 1')}${await ph(`${R2}/free2-390.png`, 'Free game 2')}${await ph(`${R2}/third-try-390.png`, '3rd try: come back tomorrow')}</div>`,
    how: ['Every signed-in customer gets 2 free games a day.', 'You can change the number in Play & Win settings.'] },
  { t: 'A bonus game after every paid order', s: 'Each online order gives one extra game.', body: async () => `<div class="row">
      ${await ph(`${R2}/play-390.png`, 'Each paid order adds a bonus game')}${await ph(`${R2}/win-390.png`, 'Bonus game prize')}</div>`,
    how: ['Pay online, get a bonus game.', 'It can be played within 7 days of the order.'] },
  { t: 'Prizes, and the silver coin', s: 'Points, gift cards, discount codes and a real silver coin.', body: async () => `<div class="row">
      ${await ph(`${R2}/claim-form-390.png`, 'Winner sends the address')}${await ph(`${R2}/prize-approved-390.png`, 'Status in My prizes')}
      <div class="col">${wide(`${P}/gift-claims.png`, 'Admin: Approve, then Mark shipped', 'adm')}</div></div>`,
    how: ['The coin winner fills in the address.', 'You Approve, then Mark shipped (or Reject).', 'The customer sees each step under My prizes.'] },
  { t: 'Points scratch card after payment', s: 'Right after paying, the customer scratches to see the points.', body: async () => `<div class="row">
      ${await ph(`${R1}/popup-390.png`, 'Scratch to reveal')}${await ph(`${R1}/revealed-390.png`, 'Points earned')}
      <div class="col big"><div class="stat"><b>₹500</b><span>order = 2 points</span></div><div class="stat"><b>1 point</b><span>= ₹2 off</span></div></div></div>`,
    how: ['Points reach the wallet when the order is delivered.', 'They are used at checkout on the next order.'] },
  { t: 'No-investment partners', s: 'A code for each partner: 10% off for the customer, 10% for the partner.', body: async () => `<div class="row">
      ${await ph(`${R2}/partner-390.png`, 'Code, purchases and commission')}${await ph(`${R2}/partner-redeemed-390.png`, 'Partner taps Redeem')}
      <div class="col">${wide(`${P}/payout-claim.png`, 'Admin: the request arrives, tap Mark paid', 'adm')}</div></div>`,
    how: ['The partner shares the code.', 'Redeem sends you a request; you pay and tap Mark paid.', 'The partner taps Received. Only money still owed can be redeemed.'] },
  { t: "Directors' dashboard", s: 'Where sales come from, and each director\u2019s share.', body: async () => `
      ${wide(`${P}/split.png`, 'Sales split: direct customers, partner codes, dealers', 'band')}
      ${wide(`${P}/profit.png`, 'Profit to share, after expenses', 'band')}`,
    how: ['Admin > Business partners.', 'Add each director with their share %.', 'Pick This month, Last month, This year or All time.'] },
  { t: 'Razorpay only', s: 'One clean way to pay: cards, UPI, net banking and wallets.', body: async () => `<div class="row">
      ${await ph(`${R1}/co-390.png`, 'Checkout: Pay online (Razorpay)')}${await ph(`${R1}/rzp1-390.png`, 'Razorpay payment window')}</div>`,
    how: ['No screenshot uploads or manual UPI any more.', 'Payments are confirmed automatically.'] },
];

async function build() {
  const logo = existsSync('public/black_logo.png') ? b64('public/black_logo.png') : '';
  const list = [...PAGES.map((p) => ({ t: p.t, ok: true })), { t: 'Stockist and distributor', ok: false }];
  const cover = `<section class="page cover">
    <div class="l">${logo ? `<img class="logo" src="${logo}" alt="ICONOIQ">` : ''}
      <h1>What is new<br>on your store</h1>
      <p class="sub">Everything you asked for in your voice notes is ready and tested on the website.</p>
      <p class="note">Pictures are from a test account.</p></div>
    <ol class="toc">${list.map((x, i) => `<li class="${x.ok ? '' : 'onhold'}"><i>${x.ok ? '✓' : 'II'}</i><span>${esc(x.t)}</span><em>${x.ok ? `Page ${i + 2}` : 'On hold'}</em></li>`).join('')}</ol>
  </section>`;
  let body = '';
  for (const [i, p] of PAGES.entries()) body += `<section class="page">
    <header><i class="tick">✓</i><div><h2>${esc(p.t)}</h2><p>${esc(p.s)}</p></div><span class="pn">${i + 2}</span></header>
    <div class="stage">${await p.body()}</div>
    <footer><span class="lbl">How to use</span>${steps(p.how)}</footer></section>`;
  body += `<section class="page hold">
    <div class="pause">II</div><h2>Stockist and distributor</h2>
    <p>On hold, as you asked. Tell us when you want it and we will start.</p></section>`;
  body += `<section class="page last">
    <h2>Three steps to start</h2>
    ${steps(['Admin > Commerce > Play & Win: set the prizes and switch it on.', 'Admin > Business partners: add the directors and their share %.', 'Admin > Partners: approve partners; each gets a code.'])}
    ${logo ? `<img class="logo" src="${logo}" alt="ICONOIQ">` : ''}</section>`;

  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { size: A4 landscape; margin: 0 }
    * { box-sizing: border-box; margin: 0; padding: 0 }
    body { font-family: 'Segoe UI', system-ui, sans-serif; color: ${C.ink}; background: ${C.paper} }
    .page { width: 297mm; height: 210mm; padding: 10mm 12mm 9mm; page-break-after: always; overflow: hidden; background: ${C.paper}; display: flex; flex-direction: column }
    .page:last-child { page-break-after: auto }
    .cover { flex-direction: row; gap: 12mm; align-items: center; background: linear-gradient(120deg, ${C.paper} 55%, #efe3d0) }
    .cover .l { flex: 1 }
    .cover .logo { height: 24mm; width: auto }
    .cover h1 { font: 800 40pt/1.05 'Segoe UI', sans-serif; color: ${C.band}; margin-top: 10mm }
    .cover .sub { font-size: 15pt; line-height: 1.45; margin-top: 6mm; max-width: 120mm }
    .cover .note { font-size: 10pt; margin-top: 4mm; opacity: .7 }
    .toc { flex: 1.05; list-style: none; background: #fff; border: 1px solid ${C.stone}; border-radius: 6mm; padding: 6mm 7mm }
    .toc li { display: flex; align-items: center; gap: 4mm; padding: 2.1mm 0; border-bottom: 1px dashed ${C.stone}; font-size: 12.5pt }
    .toc li:last-child { border-bottom: 0 }
    .toc i { width: 8mm; height: 8mm; border-radius: 50%; background: ${C.ok}; color: #fff; display: grid; place-items: center; font: 800 11pt/1 'Segoe UI'; font-style: normal; flex: none }
    .toc li.onhold i { background: ${C.gold}; font-size: 8pt; letter-spacing: -1px }
    .toc span { flex: 1; font-weight: 600 }
    .toc em { font-style: normal; font-size: 10pt; opacity: .65 }
    header { display: flex; align-items: center; gap: 5mm; margin-bottom: 4mm }
    .tick { width: 13mm; height: 13mm; border-radius: 50%; background: ${C.ok}; color: #fff; display: grid; place-items: center; font: 800 17pt/1 'Segoe UI'; font-style: normal; flex: none }
    header div { flex: 1 }
    h2 { font: 800 23pt/1.1 'Segoe UI', sans-serif; color: ${C.band} }
    header p { font-size: 12.5pt; margin-top: 1mm }
    .pn { font: 700 11pt 'Segoe UI'; opacity: .5 }
    .stage { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 4mm; justify-content: center }
    .row { display: flex; gap: 7mm; justify-content: center; align-items: flex-start; min-height: 0 }
    figure { display: flex; flex-direction: column; align-items: center; gap: 2mm }
    figcaption { font-size: 10pt; font-weight: 600; text-align: center; max-width: 60mm }
    .ph img { height: 118mm; width: auto; border-radius: 5mm; border: 1.6mm solid ${C.ink}; background: #fff; box-shadow: 0 2mm 6mm rgba(43,26,18,.18) }
    .wd img { max-width: 100%; border-radius: 3mm; border: 1px solid ${C.stone}; background: #fff; box-shadow: 0 1.5mm 5mm rgba(43,26,18,.12) }
    .wd.band img { width: 270mm }
    .wd.adm img { width: 148mm }
    .wd.mob img { width: 52mm }
    .wd.band + .row { align-items: center }
    .col { display: flex; flex-direction: column; justify-content: center; align-self: center; gap: 5mm }
    .stat { background: #fff; border: 1px solid ${C.stone}; border-radius: 5mm; padding: 6mm 9mm; text-align: center }
    .stat b { display: block; font: 800 26pt/1 'Segoe UI'; color: ${C.band} }
    .stat span { font-size: 13pt }
    footer { display: flex; align-items: center; gap: 5mm; background: ${C.band}; color: #fff; border-radius: 4mm; padding: 3mm 5mm; margin-top: 4mm }
    .lbl { font: 800 9.5pt 'Segoe UI'; letter-spacing: .12em; text-transform: uppercase; color: ${C.gold}; flex: none }
    .how { list-style: none; display: flex; gap: 6mm; flex-wrap: wrap }
    .how li { display: flex; gap: 2.5mm; align-items: center; font-size: 11.5pt }
    .how b { width: 6.5mm; height: 6.5mm; border-radius: 50%; background: ${C.gold}; color: ${C.ink}; display: grid; place-items: center; font: 800 9.5pt/1 'Segoe UI'; flex: none }
    .hold, .last { align-items: center; justify-content: center; text-align: center; gap: 6mm }
    .pause { width: 30mm; height: 30mm; border-radius: 50%; background: ${C.gold}; display: grid; place-items: center; font: 900 26pt 'Segoe UI'; letter-spacing: -3px }
    .hold p { font-size: 16pt; max-width: 170mm }
    .last .how { flex-direction: column; gap: 5mm; align-items: flex-start; background: ${C.band}; color: #fff; border-radius: 6mm; padding: 9mm 12mm }
    .last .how li { font-size: 15pt }
    .last .how b { width: 9mm; height: 9mm; font-size: 12pt }
    .last .logo { height: 16mm; width: auto; margin-top: 4mm }
  </style></head><body>${cover}${body}</body></html>`;

  mkdirSync(OUT_DIR, { recursive: true });
  const b = await chromium.launch();
  const p = await b.newPage();
  await p.setContent(html, { waitUntil: 'load' });
  await p.pdf({ path: PDF, format: 'A4', landscape: true, printBackground: true, preferCSSPageSize: true });
  if (process.argv.includes('--preview')) {
    await p.setViewportSize({ width: 1123, height: 794 });
    const secs = await p.locator('section.page').all();
    mkdirSync(`${P}/preview`, { recursive: true });
    for (const [i, s] of secs.entries()) await s.screenshot({ path: `${P}/preview/p${String(i + 1).padStart(2, '0')}.png` });
  }
  await b.close();
  console.log(`PDF: ${PDF} (${PAGES.length + 3} pages)${sharp ? '' : ' (sharp missing: phone shots not cropped)'}`);
}
await build();
