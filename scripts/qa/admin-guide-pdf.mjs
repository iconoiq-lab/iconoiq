// Turns the marked guide screenshots (.shots/guide/<id>.jpg) into one A4 landscape PDF:
// a cover with the contents, then one page per admin screen (big picture + numbered steps).
// Called by admin-guide.mjs build; nothing raw (URLs, IDs) is printed.
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire('C:/Users/chala/AppData/Roaming/npm/node_modules/playwright/package.json')('playwright');

const PDF = 'docs/admin-guide/ICONOIQ-Admin-Guide.pdf';
const C = { ink: '#2b1a12', paper: '#f8f2e8', band: '#794120', stone: '#e1d2bc', mark: '#e11d48' };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const img = (p, type) => `data:${type};base64,${readFileSync(p).toString('base64')}`;

export async function buildPdf(guide, dir) {
  const pages = guide.filter((g) => existsSync(`${dir}/${g.id}.jpg`));
  const logo = existsSync('public/black_logo.png') ? img('public/black_logo.png', 'image/png') : '';
  const cover = `
  <section class="page cover">
    ${logo ? `<img class="logo" src="${logo}" alt="ICONOIQ">` : '<div class="word">ICONOIQ</div>'}
    <h1>Admin guide</h1>
    <p class="sub">How to run the ICONOIQ store. Look at the picture, follow the red numbers.</p>
    <ol class="toc">${pages.map((g, i) => `<li><span>${i + 2}</span>${esc(g.title)}</li>`).join('')}</ol>
  </section>`;
  const body = pages.map((g, i) => `
  <section class="page">
    <header><span class="pn">${i + 2}</span><div><h2>${esc(g.title)}</h2>${g.intro ? `<p>${esc(g.intro)}</p>` : ''}</div></header>
    <div class="row">
      <img class="shot" src="${img(`${dir}/${g.id}.jpg`, 'image/jpeg')}" alt="">
      <ol class="steps">${(g.steps || []).map((s, k) => `<li><b>${k + 1}</b><span>${esc(s)}</span></li>`).join('')}</ol>
    </div>
  </section>`).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { size: A4 landscape; margin: 0 }
    * { box-sizing: border-box; margin: 0; padding: 0 }
    body { font-family: 'Segoe UI', system-ui, sans-serif; color: ${C.ink}; background: ${C.paper} }
    .page { width: 297mm; height: 210mm; padding: 11mm 12mm; page-break-after: always; overflow: hidden; background: ${C.paper} }
    .page:last-child { page-break-after: auto }
    .cover { display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: auto auto 1fr; column-gap: 14mm; background: ${C.paper} }
    .cover .logo { height: 26mm; width: auto; grid-column: 1 }
    .cover .word { font: 800 34pt/1 'Segoe UI', sans-serif; letter-spacing: .08em; color: ${C.band} }
    .cover h1 { grid-column: 1; font: 800 44pt/1.05 'Segoe UI', sans-serif; margin-top: 12mm; color: ${C.band} }
    .cover .sub { grid-column: 1; font-size: 15pt; line-height: 1.45; margin-top: 6mm; max-width: 120mm }
    .toc { grid-column: 2; grid-row: 1 / span 3; list-style: none; columns: 1; align-self: start; background: #fff; border-radius: 6mm; padding: 7mm 8mm; border: 1px solid ${C.stone} }
    .toc li { display: flex; gap: 4mm; align-items: baseline; font-size: 11.5pt; padding: 1.25mm 0; border-bottom: 1px dashed ${C.stone} }
    .toc li:last-child { border-bottom: 0 }
    .toc span { min-width: 8mm; font-weight: 800; color: ${C.band} }
    header { display: flex; gap: 5mm; align-items: center; margin-bottom: 6mm }
    .pn { width: 13mm; height: 13mm; border-radius: 50%; background: ${C.band}; color: #fff; display: grid; place-items: center; font: 800 15pt/1 'Segoe UI', sans-serif; flex: none }
    h2 { font: 800 22pt/1.1 'Segoe UI', sans-serif; color: ${C.band} }
    header p { font-size: 12pt; margin-top: 1mm }
    .row { display: grid; grid-template-columns: auto 1fr; gap: 7mm; align-items: start }
    .shot { max-width: 205mm; max-height: 152mm; width: auto; height: auto; border-radius: 3mm; border: 1px solid ${C.stone}; box-shadow: 0 2mm 6mm rgba(43,26,18,.15); background: #fff }
    .steps { list-style: none; display: grid; gap: 4mm }
    .steps li { display: grid; grid-template-columns: 10mm 1fr; gap: 3mm; align-items: start; font-size: 13pt; line-height: 1.35 }
    .steps b { width: 9mm; height: 9mm; border-radius: 50%; background: ${C.mark}; color: #fff; display: grid; place-items: center; font: 800 12pt/1 'Segoe UI', sans-serif }
  </style></head><body>${cover}${body}</body></html>`;
  mkdirSync('docs/admin-guide', { recursive: true });
  const b = await chromium.launch();
  const p = await b.newPage();
  await p.setContent(html, { waitUntil: 'load' });
  await p.pdf({ path: PDF, format: 'A4', landscape: true, printBackground: true, preferCSSPageSize: true });
  // Page previews for a visual check.
  if (process.env.GUIDE_PREVIEW) {
    await p.setViewportSize({ width: 1123, height: 794 });
    const secs = await p.locator('section.page').all();
    for (const [i, s] of secs.entries()) await s.screenshot({ path: `${dir}/pdf-p${String(i + 1).padStart(2, '0')}.png` });
  }
  await b.close();
  console.log(`PDF: ${PDF} (${pages.length + 1} pages)`);
}
