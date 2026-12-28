#!/usr/bin/env node
// Ehitab avaliku staatilise lehe web/index.html (üks fail, andmed sees). Kasutus: node scraper/build_ui.js
// Andmed: Tallinna ja Jõhvi müügikuulutused (kv.ee + city24), hinnangud scraper/deal2.js loogikaga. Ei näita Kaavee ega meie maksimumhindu.
const fs = require('fs'); const path = require('path');
const D = require('./deal2.js'); const { assess, R, floors, riskHits, T } = D;
R.tallinn.maxPrice = 1e9; R.johvi.maxPrice = 1e9; R.minDisc = 0;
const rows = [];
for (const x of T.clean) {
  if (x.excl || x.booked || x.price < 3000) continue;
  if (x.city !== 'Tallinn' && x.city !== 'Jõhvi') continue;
  if (x.price > 400000) continue;
  let a; try { a = assess(x, true); } catch (e) { continue; }
  const fl = floors(x); const flags = [];
  if (fl && fl.f === fl.of) flags.push('viimane korrus');
  if (fl && fl.f <= 0) continue; // 0. korrus / sokkel välja
  for (const r of (a.risk || [])) flags.push(r);
  if (a.disc !== null && a.disc !== undefined && a.disc > 0.35) flags.push('soodsus ebatavaliselt suur, kontrolli');
  if (a.sc && a.sc.conf === 'madalam') flags.push('võrdlus laiemast piirkonnast');
  if (String(x.id).startsWith('c24-')) flags.push('city24 kuulutus, aktiivsust ei saa kontrollida');
  rows.push({ id: x.id, u: x.url, s: String(x.id).startsWith('c24-') ? 'city24' : 'kv.ee',
    a: String(x.address).split(',')[0].trim(), d: x.district || x.city, c: x.city,
    p: Math.round(x.price), m: +(+x.area).toFixed(1), r: x.rooms, f: fl ? fl.f : null, of: fl ? fl.of : null,
    y: x.year || null, k: x.cond === 'N' ? 'N' : (x.cond === 'R' || x.cond === 'P') ? 'R' : 'M',
    disc: a.disc === null || a.disc === undefined ? null : +a.disc.toFixed(3),
    yl: a.lt ? +a.lt.net.toFixed(3) : null, fl: flags });
}
const html = fs.readFileSync(path.join(__dirname, '..', 'web', 'template.html'), 'utf8')
  .replace('/*DATA*/[]', JSON.stringify(rows)).replace('__DATE__', new Date().toISOString().slice(0, 10)).replace('__N__', String(rows.length));
fs.writeFileSync(path.join(__dirname, '..', 'web', 'index.html'), html);
console.log(`web/index.html: ${rows.length} kuulutust, ${(html.length / 1024).toFixed(0)} kB`);
