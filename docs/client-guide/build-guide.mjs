// Builds the ICONOIQ admin guide (Tenglish) from shots/*.png + shots/*.json
// and prints it to ICONOIQ-Admin-Guide.pdf.
// Usage (repo root): node docs/client-guide/build-guide.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { chromium } = require(path.join(execSync('npm root -g').toString().trim(), 'playwright'));

const CW = 714; // content width inside a page (794 - 2*40)
const R = 15; // marker circle radius

const md = (s) => s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');

function fig(name, { maxW = CW - 44, maxH = 520, maxS = 1.1, mt = 0, mb = 0 } = {}) {
  const j = JSON.parse(fs.readFileSync(path.join(DIR, 'shots', `${name}.json`), 'utf8'));
  const s = Math.min(maxW / j.w, maxH / j.h, maxS);
  const W = Math.round(j.w * s), H = Math.round(j.h * s);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  let marks = '';
  for (const m of j.marks) {
    const bx = m.x * s - 4, by = m.y * s - 4, bw = m.w * s + 8, bh = m.h * s + 8;
    marks += `<div class="box" style="left:${bx}px;top:${by}px;width:${bw}px;height:${bh}px"></div>`;
    let cx, cy;
    switch (m.at || 'left') {
      case 'right': cx = bx + bw + R + 5; cy = by + bh / 2; break;
      case 'top': cx = bx + Math.min(bw / 2, 60); cy = by - R - 5; break;
      case 'bottom': cx = bx + Math.min(bw / 2, 60); cy = by + bh + R + 5; break;
      default: cx = bx - R - 5; cy = by + bh / 2;
    }
    cx = clamp(cx, -R - 4, W + R + 4);
    cy = clamp(cy, -R - 4, H + R + 4);
    marks += `<div class="dot" style="left:${cx - R}px;top:${cy - R}px">${m.n}</div>`;
  }
  return `<div class="fig" style="width:${W}px;height:${H}px${mt ? `;margin-top:${mt}px` : ''}${mb ? `;margin-bottom:${mb}px` : ''}"><img src="shots/${name}.png" style="width:${W}px;height:${H}px">${marks}</div>`;
}

const steps = (arr, start = 1) =>
  `<ol class="steps">${arr.map((t, i) => {
    if (t.startsWith('-')) return `<li class="plain"><span class="dash"></span><div>${md(t.slice(1).trim())}</div></li>`;
    return `<li><span class="num">${i + start}</span><div>${md(t)}</div></li>`;
  }).join('')}</ol>`;
const tip = (t) => `<div class="tip"><b>Gurtu pettukondi:</b> ${md(t)}</div>`;
const warn = (t) => `<div class="warn"><b>Jagratta:</b> ${md(t)}</div>`;

let pageNo = 0;
function page(chapter, title, body, { sub = '' } = {}) {
  pageNo += 1;
  return `<section class="page">
    <header><span class="chip">${chapter}</span><h1>${title}</h1>${sub ? `<p class="sub">${md(sub)}</p>` : ''}</header>
    <div class="body">${body}</div>
    <footer><span>ICONOIQ Admin Guide</span><span>${pageNo}</span></footer>
  </section>`;
}
const side = (figHtml, right) => `<div class="side"><div class="sfig">${figHtml}</div><div class="sright">${right}</div></div>`;

const pages = [];

// ---- Cover ----
pageNo += 1;
pages.push(`<section class="page cover">
  <img class="logo" src="../../public/black_logo_full.png" alt="ICONOIQ">
  <h1 class="big">Admin Guide</h1>
  <p class="lead">Mee ICONOIQ shop ni phone lo, laptop lo sulabham ga nadipinchadaniki, step by step.</p>
  <div class="toc">
    <h2>Ee guide lo emi undi</h2>
    <ol>
      <li><b>Login</b> mariyu <b>Dashboard</b></li>
      <li><b>Business partners</b>, <b>Dealers</b>, <b>Partners</b>: teda enti?</li>
      <li><b>Products</b>: add, edit, photos, price, stock, hide</li>
      <li><b>Categories</b></li>
      <li><b>Orders</b>: status maarchadam, UPI payment check</li>
      <li><b>Coupons</b>: discount code create cheyadam</li>
      <li><b>Scratch &amp; Win</b> mariyu gift scratch card</li>
      <li><b>Payments</b>: UPI ID set cheyadam</li>
      <li><b>Banners</b>, <b>Settings</b> mariyu migatha menu</li>
    </ol>
  </div>
  <div class="legend">
    <div><span class="dot static">1</span> Red circle = step number. Kinda adhe number step chadavandi.</div>
    <div><span class="lbox"></span> Red box = ikkada click cheyandi / type cheyandi.</div>
    <div><span><b>Bold words</b> = screen meeda unna button / menu peru, alaage.</span></div>
  </div>
  <footer><span>ICONOIQ Admin Guide</span><span>1</span></footer>
</section>`);

// ---- 1. Login + dashboard ----
pages.push(page('1 · Login', 'Admin lo login avvadam', side(fig('login', { maxW: 330, maxH: 700 }),
  `<p class="note">DTS team ichina admin link open cheyandi. Ee login page vastundi. Pai numbers ni follow avvandi.</p>` + steps([
    '**Admin email** box lo mee admin email type cheyandi.',
    '**Password** box lo mee password type cheyandi.',
    '**Sign in** press cheyandi. Dashboard open avtundi.',
  ]) + tip('Password evariki cheppakandi. Shop computer lo pani ayyaka **Logout** (menu kinda) press cheyandi.'))));

pages.push(page('1 · Dashboard', 'Dashboard: mee shop oka chupu lo', fig('dashboard', { maxH: 300, mb: 50 }) + steps([
  '**Total revenue**: deliver ayina orders nunchi vachina mottam dabbu.',
  '**Total orders**: mottam entha orders vachayi, andulo entha inka pending lo unnayi.',
  '**Products**: shop lo entha products unnayi, entha out of stock.',
  '**Low stock items**: stock takkuva unna products. Twaraga stock add cheyandi.',
]) + tip('Login avvagane prathi roju modata ee 4 cards chudandi. Pending orders unte **Orders** ki vellandi.'),
{ sub: 'Login ayyaka modata kanipinche page idi.' }));

pages.push(page('1 · Menu', 'Left side menu: ekkada emi undi', side(fig('menu', { maxW: 260, maxH: 880, maxS: 0.9 }),
  steps([
    '**Products**: products add / edit cheyadam.',
    '**Orders**: customers order chesinavi, payment check.',
    '**Business partners**: owners, profit share lekka.',
    '**Dealers**: bulk ga konese shops (stockists).',
    '**Partners**: code tho refer chese teachers / academies.',
    '**Coupons**: discount codes.',
    '**Commerce**: Payments (UPI), Scratch &amp; Win settings.',
    '**Settings**: mee profile, order alert WhatsApp number.',
  ]) + `<p class="note">Menu lo item press cheste aa page right side lo open avtundi. Number unna items (ex: <b>Dealers 1</b>) ante akkada meeru chudalsina kotha application undi.</p>`)));

pages.push(page('1 · Phone lo', 'Phone lo admin vaadadam', `<div class="pair">${fig('mobile-closed', { maxW: 300, maxH: 590 })}${fig('mobile-open', { maxW: 300, maxH: 590 })}</div>`
  + steps([
    'Phone lo menu dagi untundi. Paina left lo unna <b>☰</b> (Open menu) button press cheyandi.',
    '-Right picture laaga menu open avtundi. Kavalsina item press cheyandi.',
  ]), { sub: 'Phone lo kuda anni panulu cheyochu. Menu matrame dagi untundi.' }));

// ---- 2. Partners vs Business partners vs Dealers ----
pages.push(page('2 · Teda', 'Business partners, Dealers, Partners: teda enti?', `<div class="trio">${fig('trio-menu', { maxW: 260, maxH: 150, maxS: 1.0 })}
  <p>Menu lo ee <b>3</b> peru dagara dagara untayi kani <b>3 veru veru vaallu</b>. Ee table chusthe clear avtundi.</p></div>
  <table class="cmp">
    <tr><th></th><th>Business partners</th><th>Dealers</th><th>Partners</th></tr>
    <tr><td class="rh">Evaru?</td><td>ICONOIQ owners / co-owners (meeru, mee business bhagaswamulu)</td><td>Shops / stockists: mee products ni bulk ga konni ammevaallu</td><td>Teachers / academies: mee products ni students ki refer chesevaallu</td></tr>
    <tr><td class="rh">Vaallaki emi vastundi?</td><td>Profit lo vaalla share % (andari share kalipi 100%)</td><td>Dealer price: ₹1,50,000 paina order ki 40% off, ₹2,50,000 paina 50% off</td><td>Commission: Silver 15%, ₹2,00,000 sales tarvata Gold 30%, plus gifts</td></tr>
    <tr><td class="rh">Ela join avtaru?</td><td>Meere add chestaru (<b>ADD PARTNER</b>)</td><td>Website lo "Become a stockist" form, meeru <b>Approve</b></td><td>Website lo "Become a partner" form, meeru <b>Approve</b></td></tr>
    <tr><td class="rh">Admin lo ekkada?</td><td><b>Business partners</b></td><td><b>Dealers</b></td><td><b>Partners</b></td></tr>
  </table>
  <div class="memory"><b>Easy ga gurtu:</b><br>
    <b>Business partners</b> = owners (labham panchukuntaru)<br>
    <b>Dealers</b> = ekkuva konevaallu (discount price)<br>
    <b>Partners</b> = refer chesevaallu (commission)</div>`));

pages.push(page('2 · Examples', 'Oka chinna katha tho ardham chesukundam', `
  <div class="story"><h3>Business partners: Padma &amp; Kiran</h3>
  <p>Padma (60%), Kiran (40%) ICONOIQ owners anukondi. Ee nela store sales ₹15,700 + dealer sales ₹70,800 − kharchulu ₹11,000 = <b>₹75,500 labham</b>.</p>
  <p>Admin automatic ga lekka vestundi: Padma ki <b>₹45,300</b>, Kiran ki <b>₹30,200</b>. Loan / capital laanti "Other income" share avvadu.</p></div>
  <div class="story"><h3>Dealers: Sri Sai Art Store</h3>
  <p>Sri Sai Art Store oka shop. Website lo stockist ga apply chesaru, meeru <b>Approve</b> chesaru.</p>
  <p>Ippudu vaallu login ayithe dealer prices kanipistayi: oka order regular price lo ₹1,50,000 daatithe <b>40% off</b>, ₹2,50,000 daatithe <b>50% off</b>.</p></div>
  <div class="story"><h3>Partners: Lalitha teacher</h3>
  <p>Lalitha oka dance teacher. Partner ga approve chesaka aame ki code <b>LALI0021</b> vastundi (peru lo modati 4 aksharalu + phone chivari 4 ankelu).</p>
  <p>Students checkout lo ee code type chesi konte, order deliver ayyaka Lalitha ki <b>15% commission</b>. Return time ayyaka meeru aa dabbu ichi record chestaru; Lalitha <b>Received</b> press chestundi.</p></div>
  ${tip('Partner thana code thane vaadithe adi family discount matrame, commission raadu.')}`,
  { sub: 'Ee perlu anni demo kosam. Mee shop lo mee nijamaina vaalla perlu untayi.' }));

pages.push(page('2 · Business partners', 'Business partners: profit share', fig('business-partners', { maxH: 500 }) + steps([
  '**ADD PARTNER**: kotha owner / co-owner ni add chesi share % ivvandi. Andari share kalipi 100% minchakudadu.',
  'Time choose cheyandi: **This month**, **Last month**, **This year (Apr-Mar)**, **All time**.',
  '**Profit to share** = Store sales + Dealer sales − Expenses. Idi panchukune dabbu.',
  'Prathi partner card lo vaalla share % mariyu vaallaki vachhe dabbu.',
  '**Add expense**: rent, ads laanti kharchulu ikkada raayandi. Shop lo cash / bank lo vachina sales ki **Add income**.',
])));

pages.push(page('2 · Dealers', 'Dealers: stockist applications', fig('dealers', { maxH: 300 }) + steps([
  'Tabs: **Pending** (kotha applications), **Approved**, **Rejected**, **Suspended**.',
  'Shop peru, contact, city chudandi. Correct shop ena ani check cheyandi.',
  '**Approve** press cheste vaallaki dealer prices kanipistayi. Correct kaakapothe **Reject**.',
  '**Dealer settings**: dealer discount rules (40% / 50%) ikkada untayi.',
]) + tip('Oka product ki fixed dealer price pedithe (Products page lo), aa price ye vaadutundi.')));

pages.push(page('2 · Partners', 'Partners: kotha applications', side(fig('partners-apps', { maxW: 400, maxH: 640, maxS: 0.8 }),
  `<p class="note"><b>Partners</b> page lo <b>Applications</b> tab lo kotha requests untayi.</p>` + steps([
    'Application lo peru, academy details chudandi.',
    '**Partner code** automatic ga vastundi. Kavalante maarchavachu.',
    '**Approve** press cheyandi. Partner ki code active avtundi.',
  ]))));

pages.push(page('2 · Partners', 'Partners: list, earnings, payouts', fig('partners-list', { maxH: 300 }) + steps([
  '**Partners** tab: approve ayina partners andaru ikkada.',
  'Partner code (ex: LALI0021). Partner ee code ni students ki istaru.',
  '**Manage**: sales, earnings chudandi, payout ichinappudu record cheyandi.',
]) + `<div class="facts"><p><b>Commission ela?</b> Silver = deliver ayina sales lo 15%. ₹2,00,000 mottam sales tarvata Gold = 30%. Prathi ₹10,000 sales ki 1 g silver coin laanti gifts kuda.</p>
<p><b>Claims</b> tab: partners adige gifts (catalogue, pamphlets, standee, coin...) ikkada. <b>Settings</b> tab: commission rules.</p></div>`
+ tip('Earnings return time aipoyaka matrame ivvadaniki ready avtayi.')));

// ---- 3. Products ----
pages.push(page('3 · Products', 'Products list', fig('products', { maxH: 420 }) + steps([
  '**ADD PRODUCT**: kotha product add cheyadaniki.',
  'Search box: product peru / SKU type chesi vethakandi.',
  '**Hidden**: customers ki kanipinchani products ikkada. **Sold out**, **No photos** kuda chudandi.',
  'Product card press cheste edit page open avtundi.',
])));

pages.push(page('3 · Products', 'Product add / edit: peru, category, hide', fig('product-basic', { maxH: 450 }) + steps([
  '**Product name** type cheyandi.',
  '**Category** select cheyandi.',
  '**Description**: product gurinchi simple ga raayandi.',
  '**Live in store** switch: ON = customers ki kanipistundi. OFF = hide (delete avvadu).',
  'Anni ayyaka **Save product** press cheyandi.',
]) + tip('Product ni teeseyyakandi, hide cheyandi. Malli kavalante switch ON chesthe chaalu.')));

pages.push(page('3 · Products', 'Product photos', fig('product-media', { maxH: 420 }) + steps([
  'Ee box press chesi phone / computer nunchi photos select cheyandi (leda drag chesi vadalandi).',
  '**Cover** ani unna photo ye shop lo modata kanipistundi.',
]) + tip('Photo lekunda product live avvadu. Clear, light ekkuva unna photos pettandi.') + `<p class="note">Photos petti kindaki scroll chesi <b>Save product</b> press cheyandi.</p>`));

pages.push(page('3 · Products', 'Price mariyu stock', fig('product-price', { maxH: 420 }) + steps([
  '**Original price**: cut chesi chupinche paata price (MRP).',
  '**Price**: customer nijanga pay chese price.',
  '**Dealer price**: dealers ki fixed price (optional). Ivvakapothe 40% / 50% rule vaadutundi.',
  '**Stock**: entha pieces unnayo. 0 aithe "Sold out" ayyi automatic ga hide avtundi.',
]) + `<p class="note">Maarchina tarvata <b>Save product</b> marchipokandi.</p>`));

// ---- 4. Categories ----
pages.push(page('4 · Categories', 'Categories', fig('categories', { maxH: 360 }) + steps([
  'Kotha category peru type cheyandi.',
  '**ADD CATEGORY** press cheyandi.',
  'Switch: category ni shop lo chupinchadam / dachadam.',
  '**Rename**: peru maarchadam.',
  '**Subcategories**: category lopala chinna groups.',
])));

// ---- 5. Orders ----
pages.push(page('5 · Orders', 'Orders list', fig('orders', { maxH: 380 }) + steps([
  'Search: order number leda customer peru tho vethakandi.',
  'Status filter: Pending, Packed, Delivered laanti orders matrame chudadaniki.',
  '**UPI to check**: ee order ki UPI payment meeru check cheyali.',
  '**Open details**: order full details open avtayi.',
])));

pages.push(page('5 · Orders', 'UPI payment check cheyadam', fig('order-upi', { maxH: 360 }) + steps([
  '**Amount to receive**: customer pay cheyalsina dabbu.',
  '**UTR / reference**: customer ichina 12 ankela UTR number.',
  'Customer pampina payment screenshot. Press cheste pedda ga kanipistundi.',
  'Mee bank / UPI app lo ade amount, ade UTR vachindo check cheyandi. Vachithe **Approve payment**.',
  'Dabbu raakapothe leda UTR tappu ayithe **Reject**.',
]) + warn('Screenshot matrame chusi approve cheyakandi. Mee bank / UPI app lo dabbu vachindani chusaake <b>Approve payment</b>.')));

pages.push(page('5 · Orders', 'Order status maarchadam', fig('order-status', { maxH: 200 }) + steps([
  '**Order status** dropdown lo kotha status select cheyandi.',
  'Leda **Mark as …** button press cheste next step ki velthundi.',
]) + `<div class="flow"><span>Pending</span>→<span>Processing</span>→<span>Packed</span>→<span>Out for delivery</span>→<span>Delivered</span></div>
<p class="note">Status mundu ki matrame velthundi, venakki raadu. Kabatti jagratta ga maarchandi.</p>`
+ tip('<b>Delivered</b> ayyaka ne aa sale <b>Total revenue</b> lo, partner commission lo kalustundi.')));

// ---- 6. Coupons ----
pages.push(page('6 · Coupons', 'Coupons list', fig('coupons', { maxH: 420 }) + steps([
  '**NEW COUPON**: kotha discount code.',
  'Coupon code (ex: FESTIVE200). Customers checkout lo idi type chestaru.',
  '**Live now** = ippudu pani chestundi.',
  '**Edit**: coupon maarchadam.',
])));

pages.push(page('6 · Coupons', 'Kotha coupon create cheyadam', side(fig('coupon-new', { maxW: 380, maxH: 900, maxS: 0.7 }), steps([
  '**Code**: customers type chese code (ex: DIWALI15).',
  '**Type**: Percentage off (%) leda fixed ₹ amount.',
  '**Discount %**: entha discount (15 = 15%).',
  '**Min order value (₹)**: inta order paina matrame coupon pani chestundi.',
  '**Valid to**: e date varaku pani cheyali.',
  'Anni check chesi **CREATE COUPON** press cheyandi.',
]) + tip('<b>Show in offer banner</b> ON chesthe code website pai strip lo kanipistundi.'))));

// ---- 7. Scratch & Win ----
pages.push(page('7 · Scratch &amp; Win', 'Scratch &amp; Win settings', fig('scratch-settings', { maxH: 560 }) + steps([
  '**Commerce** lo **Scratch &amp; Win** tab open cheyandi.',
  'Switch ON chesthe customers ki scratch cards vastayi.',
  '**Minimum order (₹)**: inta order chesthe scratch card.',
  '**Card expires after (days)**: card enni rojulu pani chestundi.',
  '**Add prize**: prizes (5%, 10%...) mariyu vaati chances.',
  '**Save scratch &amp; win** press cheyandi.',
])));

pages.push(page('7 · Scratch &amp; Win', 'Gift scratch card (evarikaina pampandi)', `<div class="soon">Coming soon after update: ee option next update tarvata mee admin lo vastundi.</div>`
  + fig('scratch-gift', { maxH: 450 }) + steps([
  '**Name (optional)**: evariki isthunnaro vaalla peru.',
  '**WhatsApp number (optional)**: vaalla number.',
  '**Prize**: card lo emi gift.',
  '**Coupon**: prize ga ivvalsina coupon code select cheyandi.',
  '**Make scratch card** press cheyandi.',
  '**Share on WhatsApp**: card ni WhatsApp lo pampandi.',
])));

// ---- 8. Payments ----
pages.push(page('8 · Payments', 'UPI payment set cheyadam', fig('payments', { maxH: 450 }) + steps([
  '**Commerce** lo **Payments** tab open cheyandi.',
  '**UPI QR (checked by hand)** select cheyandi.',
  '**UPI ID**: mee shop UPI ID type cheyandi.',
  '**Name on the UPI account**: bank lo unna peru, exact ga.',
  '**Save payment settings** press cheyandi.',
]) + tip('Ippudu customers mee UPI ki pay chesi UTR + screenshot pamputaru. Prathi order ni <b>Orders</b> lo check chesi approve cheyandi (page 18).')));

// ---- 9. Others ----
pages.push(page('9 · Banners', 'Home page banners', fig('banners', { maxH: 340 }) + steps([
  '**Add banner**: home page lo kotha pedda photo / offer.',
  '**Edit**: banner photo, matalu maarchadam.',
  '**Delete**: banner teeseyyadam.',
]) + `<p class="note">Banners <b>Content and media</b> menu lopala untayi.</p>`));

pages.push(page('9 · Settings', 'Mee profile mariyu order alerts', fig('settings', { maxH: 480 }) + steps([
  '**Display name**: admin lo kanipinche mee peru.',
  '**WhatsApp number for order alerts**: kotha order vachinappudu ee number ki message vastundi.',
  '**Save changes** press cheyandi.',
])));

pages.push(page('9 · Migatha menu', 'Migatha menu items: oka line lo', `<table class="other">
  <tr><td><b>Customers</b></td><td>Register ayina customers list, vaalla orders.</td></tr>
  <tr><td><b>Gift cards</b></td><td>Gift cards ivvadam, vaati balance chudadam.</td></tr>
  <tr><td><b>Video calls</b></td><td>Customers book chesina demo video calls.</td></tr>
  <tr><td><b>Newsletter</b></td><td>Website footer lo email ichina vaalla list.</td></tr>
  <tr><td><b>AI prompts</b></td><td>Product photos kosam ready prompts.</td></tr>
  <tr><td><b>Image compressor</b></td><td>Pedda photos ni chinna size ki maarchadam (upload fast avtundi).</td></tr>
  <tr><td><b>Marketing</b></td><td>Offers, announcements ni WhatsApp lo, website notification ga pampadam.</td></tr>
  <tr><td><b>WhatsApp</b></td><td>Customers ki approved WhatsApp messages pampadam.</td></tr>
  <tr><td><b>Storage</b></td><td>Free photo storage entha vaadamu, entha migilindi.</td></tr>
  <tr><td><b>Content and media</b></td><td>Home page banners, collections, videos, customer reviews, footer.</td></tr>
</table>` + tip('Theliyani button press chese mundu DTS team ni adagandi. Edaina <b>Delete</b> chesthe malli raadu.')));

// ---- Last page ----
pageNo += 1;
pages.push(`<section class="page last">
  <img class="logo" src="../../public/black_logo_full.png" alt="ICONOIQ">
  <h1 class="big">Doubt unte DTS team ki WhatsApp cheyandi</h1>
  <p class="lead">Edaina artham kaakapothe, screen photo teesi DTS team ki WhatsApp lo pampandi. Memu step by step chepthamu.</p>
  <div class="memory center"><b>Prathi roju 3 pani:</b><br>1. Dashboard lo pending orders chudandi.<br>2. UPI orders ni bank lo check chesi approve cheyandi.<br>3. Order status ni Delivered varaku update cheyandi.</div>
  <footer><span>ICONOIQ Admin Guide</span><span>${pageNo}</span></footer>
</section>`);

const css = `
@page { size: A4; margin: 0 }
:root { --primary:#7a3e20; --bg:#f8f1e6; --fg:#2b1a11; --muted:#6b5446; --red:#d61f1f; --card:#fffaf2; }
* { box-sizing: border-box }
html, body { margin:0; padding:0; background: var(--bg); color: var(--fg); font-family: 'Figtree', system-ui, sans-serif; font-size: 19px; line-height: 1.42; -webkit-print-color-adjust: exact; print-color-adjust: exact }
.page { width: 794px; height: 1123px; padding: 36px 40px 30px; position: relative; overflow: hidden; page-break-after: always; break-after: page; background: var(--bg); display:flex; flex-direction:column }
header { margin-bottom: 14px }
.chip { display:inline-block; background: var(--primary); color:#fff; font-size: 14px; font-weight:600; letter-spacing:.04em; padding: 3px 12px; border-radius: 999px }
h1 { font-family: 'Marcellus', serif; font-weight: 400; font-size: 31px; line-height:1.2; margin: 8px 0 2px; color: var(--fg) }
.sub { margin: 2px 0 0; color: var(--muted); font-size: 17px }
.body { flex:1; display:flex; flex-direction:column; align-items:stretch }
footer { position:absolute; left:40px; right:40px; bottom:18px; display:flex; justify-content:space-between; font-size: 13px; color: var(--muted); border-top: 1px solid #e3d5c2; padding-top: 6px }
.fig { position: relative; margin: 22px auto 14px; flex: none }
.fig img { display:block; border-radius: 10px; box-shadow: 0 2px 10px rgba(60,30,10,.18); border: 1px solid #e0d0bb }
.box { position:absolute; border: 3px solid var(--red); border-radius: 9px; box-shadow: 0 0 0 2px rgba(255,255,255,.7) }
.dot { position:absolute; width: 30px; height: 30px; border-radius: 50%; background: var(--red); color:#fff; font: 700 17px/30px 'Figtree', sans-serif; text-align:center; box-shadow: 0 0 0 2.5px #fff, 0 2px 5px rgba(0,0,0,.3); z-index: 2 }
.dot.static { position: static; display:inline-block; vertical-align: middle; margin-right: 8px }
.steps { list-style:none; margin: 4px 0 8px; padding: 0 }
.steps li { display:flex; gap: 12px; margin: 0 0 9px; align-items:flex-start }
.steps .num { flex:none; width: 30px; height: 30px; border-radius:50%; background: var(--red); color:#fff; font-weight:700; font-size:17px; line-height:30px; text-align:center; margin-top: -1px }
.steps .dash { flex:none; width: 30px; height: 4px; margin-top: 12px; border-radius: 2px; background: #c9b39c }
b { font-weight: 700; color: #1d100a }
.tip, .warn, .memory, .facts, .story, .soon { border-radius: 12px; padding: 12px 16px; margin: 8px 0 }
.tip { background: #fff4d6; border-left: 5px solid #d9a320 }
.warn { background: #fde4e1; border-left: 5px solid var(--red) }
.memory { background: var(--card); border: 2px solid var(--primary); line-height: 1.6 }
.memory.center { text-align:left; max-width: 560px; margin: 26px auto }
.facts { background: var(--card); border: 1px solid #e3d5c2; font-size: 18px }
.facts p { margin: 0 0 6px }
.note { color: var(--muted); font-size: 17px; margin: 6px 0 }
.side { display:flex; gap: 22px; align-items:flex-start }
.sfig { flex:none; padding: 0 22px }
.sfig .fig { margin: 22px 0 }
.sright { flex:1; padding-top: 18px }
.pair { display:flex; justify-content:center; gap: 40px }
.pair .fig { margin: 18px 0 16px }
.trio { display:flex; gap: 10px; align-items:center }
.trio .fig { margin: 18px 30px 14px 22px }
.trio p { margin:0 }
table.cmp { width:100%; border-collapse: separate; border-spacing:0; margin: 10px 0 12px; font-size: 16.5px; line-height:1.35; background: var(--card); border: 1px solid #dcc9b2; border-radius: 12px; overflow:hidden }
table.cmp th { background: var(--primary); color:#fff; font-weight:600; padding: 10px 8px; text-align:left; font-size: 17px }
table.cmp td { padding: 10px 8px; vertical-align: top; border-top: 1px solid #eadccb }
table.cmp td.rh { font-weight:700; width: 118px; background:#f3e7d6 }
table.cmp th b, table.cmp th { color:#fff }
.story { background: var(--card); border: 1px solid #e3d5c2; margin: 0 0 14px }
.story h3 { font-family:'Marcellus', serif; font-weight:400; font-size: 24px; margin: 0 0 6px; color: var(--primary) }
.story p { margin: 0 0 6px }
.flow { display:flex; flex-wrap:wrap; align-items:center; gap: 6px; margin: 10px 0; font-size: 17px; color: var(--muted) }
.flow span { background: var(--card); border: 2px solid var(--primary); color: var(--fg); border-radius: 999px; padding: 4px 12px; font-weight:600 }
.soon { background: #e7f0ff; border-left: 5px solid #2f5fb3; font-weight: 600 }
table.other { width:100%; border-collapse: collapse; margin: 6px 0 12px; background: var(--card); border-radius: 12px; overflow:hidden }
table.other td { padding: 11px 12px; border-bottom: 1px solid #eadccb; vertical-align: top }
table.other td:first-child { width: 210px }
.cover, .last { align-items: center; text-align: center; padding-top: 90px }
.cover .logo, .last .logo { width: 330px; margin: 0 auto 26px }
.big { font-size: 52px; margin: 6px 0 10px }
.lead { font-size: 21px; max-width: 560px; margin: 0 auto 24px; color: var(--muted) }
.toc { text-align:left; background: var(--card); border: 2px solid var(--primary); border-radius: 16px; padding: 18px 26px 10px; width: 600px }
.toc h2 { font-family:'Marcellus', serif; font-weight:400; font-size: 26px; margin: 0 0 8px; color: var(--primary) }
.toc ol { margin: 0; padding-left: 26px }
.toc li { margin: 0 0 6px }
.legend { text-align:left; width: 600px; margin-top: 22px; font-size: 17px }
.legend > div { margin: 0 0 10px; display:flex; align-items:center }
.lbox { display:inline-block; width: 40px; height: 26px; border: 3px solid var(--red); border-radius: 8px; margin-right: 8px; flex:none }
.last .big { font-size: 40px; max-width: 620px }
`;

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>ICONOIQ Admin Guide</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Marcellus&family=Figtree:wght@400..700&display=block" rel="stylesheet">
<style>${css}</style></head><body>${pages.join('\n')}</body></html>`;

const htmlPath = path.join(DIR, 'guide.html');
fs.writeFileSync(htmlPath, html);

const browser = await chromium.launch();
const pg = await browser.newPage({ viewport: { width: 794, height: 1123 } });
await pg.goto(pathToFileURL(htmlPath).href, { waitUntil: 'networkidle' });
await pg.evaluate(() => document.fonts.ready);
await pg.waitForTimeout(500);
const pdfPath = path.join(DIR, 'ICONOIQ-Admin-Guide.pdf');
await pg.pdf({ path: pdfPath, format: 'A4', printBackground: true, preferCSSPageSize: true });
// overflow check: any page whose content runs past its bottom
const over = await pg.$$eval('section.page', (els) => els.map((el, i) => {
  const b = el.getBoundingClientRect();
  let maxB = 0;
  el.querySelectorAll('.body > *, .sright > *, .side, .toc, .legend, .memory').forEach((c) => { maxB = Math.max(maxB, c.getBoundingClientRect().bottom); });
  return maxB - b.top > 1123 - 40 ? `page ${i + 1}: content bottom ${Math.round(maxB - b.top)}` : null;
}).filter(Boolean));
await browser.close();
console.log(`pages: ${pages.length}`);
console.log(over.length ? `OVERFLOW:\n${over.join('\n')}` : 'no overflow');
console.log(pdfPath);
