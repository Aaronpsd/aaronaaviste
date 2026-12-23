#!/usr/bin/env node
// Sama maja hinnalangused: Kaavee (kaavee.flodur.ee) hinnamuutused + meie kv.ee andmed.
// Leiab hooned, kus vähemalt ühe korteri hind on langenud ja samas majas on veel sarnane müügikorter -
// ostjal on võimalik kahe omaniku vahel kaubelda.
// Kasutus: node scraper/sama_maja.js --fetch     (laeb Kaavee hinnalangused -> data/kaavee_drops.json)
//          node scraper/sama_maja.js --daily     (kirjutab data/sama_maja_email.txt, kui on uusi)
//          node scraper/sama_maja.js --mark-sent (märgib saadetuks -> data/sama_maja_saadetud.json)
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const D = path.join(__dirname, '..', 'data');
const API = 'https://api.flodur.ee/kaavee/v1';
const MIN_DROP = 0.03;      // min hinnalangus (osa)
const SINCE_DAYS = 45;      // kui kaua tagasi langust arvestada
const MAX_BLD = 8;          // rohkem kuulutusi majas = arendusprojekt, välja
const AREA_TOL = 0.30;      // "sarnane" = pind ±30 %
const eur = (v) => Math.round(v).toLocaleString('et-EE') + ' €';
const pct = (v) => (Math.abs(v) * 100).toFixed(1).replace('.', ',') + '%';
const rd = (f, d = []) => { try { return JSON.parse(fs.readFileSync(path.join(D, f), 'utf8')); } catch (e) { return d; } };

function get(url) {
  for (let i = 0; i < 3; i++) {
    try { return JSON.parse(execFileSync('curl', ['-s', '-m', '90', url], { maxBuffer: 1 << 28 }).toString()); } catch (e) { /* retry */ }
  }
  throw new Error('Kaavee päring ebaõnnestus: ' + url);
}
const DISTRICTS = ['HARJUMAA','HIIUMAA','IDA_VIRUMAA','JOGEVAMAA','JARVAMAA','LAANEMAA','LAANE_VIRUMAA','POLVAMAA','PARNUMAA','RAPLAMAA','SAAREMAA','TARTUMAA','VALGAMAA','VILJANDIMAA','VORUMAA'];

function fetchAll() {
  const since = new Date(Date.now() - SINCE_DAYS * 864e5).toISOString().slice(0, 10);
  const out = new Map();
  const q = (district, lo, hi) => {
    const u = `${API}/price-action?type=SALE_APARTMENT&district=${district}&since=${since}&minPrice=${lo}&maxPrice=${hi}`;
    const r = get(u);
    if (!Array.isArray(r)) throw new Error('Vigane vastus: ' + u);
    if (r.length >= 500 && hi - lo > 1000) { const m = Math.floor((lo + hi) / 2); q(district, lo, m); q(district, m + 1, hi); return; }
    if (r.length >= 500) console.error('HOIATUS: 500 piir täis', district, lo, hi);
    for (const x of r) out.set(x.listingId, x);
  };
  for (const d of DISTRICTS) q(d, 0, 300000);
  const arr = [...out.values()];
  fs.writeFileSync(path.join(D, 'kaavee_drops.json'), JSON.stringify({ since, fetched: new Date().toISOString(), items: arr }));
  console.log('Kaavee kirjeid:', arr.length, 'since', since);
}

// maja võti: "Uus-Volta 3-8, Kalamaja, Põhja-Tallinn, Tallinn" -> "uus-volta 3|kalamaja, põhja-tallinn, tallinn"
function bld(addr) {
  const parts = addr.split(',').map((s) => s.trim());
  const m = parts[0].match(/^(.*\s\d+[A-Za-zÕÄÖÜõäöü]?)(?:-\d+[A-Za-z]?)?$/);
  if (!m) return null;
  return (m[1] + '|' + parts.slice(1).join(',')).toLowerCase();
}

function analyse() {
  const kd = rd('kaavee_drops.json', { items: [] });
  const sale = [...rd('kv_sale.json'), ...rd('kv_sale_harju.json')];
  const byId = new Map(); sale.forEach((s) => byId.set(String(s.id), s));
  const buildings = new Map();
  for (const s of sale) {
    if (!s.area || !s.price || s.price < 1000 || !s.rooms) continue; // price<1000: kohatäide (nt 1 €)
    if (/villa|talu|majaosa|maja\b/i.test(s.details || '') && !/korteriomand/i.test(s.details || '')) continue;
    const yr = +((s.details || '').match(/ehitusaasta (\d{4})/) || [])[1] || 0;
    if (/\buus\b/i.test(s.details || '') && yr >= 2024) continue; // uusarendus
    const k = bld(s.address); if (!k) continue;
    if (!buildings.has(k)) buildings.set(k, new Map());
    buildings.get(k).set(String(s.id), { ...s, id: String(s.id), drop: null });
  }
  for (const x of kd.items) {
    if (x.platform !== 'KV' || x.status !== 'ACTIVE' || !x.priceInfo || x.priceInfo.rel > -MIN_DROP) continue;
    const s = byId.get(String(x.listingId)); if (!s) continue;
    if (Math.abs(s.price - x.price) > 1) continue; // hind peab vastama praegusele kuulutusele
    const k = bld(s.address); if (!k) continue;
    const b = buildings.get(k); if (!b || !b.has(String(s.id))) continue;
    b.get(String(s.id)).drop = { first: x.priceInfo.first, last: x.priceInfo.last, rel: x.priceInfo.rel, date: x.date };
  }
  const res = [];
  // Kaavee price-action päring on piiratud (500 kirjet), seega kontrollime majades, kus üks langus juba on, ka teiste korterite hinnaajaloo otse (deal API)
  const dealDrop = (id) => {
    try {
      const r = JSON.parse(require('child_process').execFileSync('curl', ['-s', '-m', '30', `https://api.flodur.ee/kaavee/v1/deal/KV/${id}`], { encoding: 'utf8' }));
      if (r.platform === 'KV' && r.status === 'ACTIVE' && r.priceInfo && r.priceInfo.rel <= -MIN_DROP) return { first: r.priceInfo.first, last: r.priceInfo.last, rel: r.priceInfo.rel, date: r.date, price: r.price };
    } catch (e) { /* ignoreeri */ }
    return null;
  };
  for (const [k, m] of buildings) {
    const list0 = [...m.values()];
    if (list0.length > MAX_BLD || list0.length < 2 || !list0.some((x) => x.drop)) continue;
    for (const f of list0) { const d = dealDrop(f.id); f.drop = d && Math.abs(d.price - f.price) <= 1 ? { first: d.first, last: d.last, rel: d.rel, date: d.date } : null; } // alati deal API (price-action fail võib olla aegunud/mittetäielik)
  }
  for (const [k, m] of buildings) {
    const list = [...m.values()];
    if (list.length > MAX_BLD) continue;
    const drops = list.filter((x) => x.drop);
    if (!drops.length || list.length < 2) continue;
    const pairs = [];
    for (const a of drops) for (const o of list) {
      if (o.id === a.id) continue;
      if (Math.abs(o.area / a.area - 1) > AREA_TOL) continue;
      pairs.push([a, o]);
    }
    if (!pairs.length) continue;
    const used = new Set(); pairs.forEach(([a, o]) => { used.add(a.id); used.add(o.id); });
    const flats = list.filter((x) => used.has(x.id)).sort((x, y) => x.eurM2 - y.eurM2);
    const nDrops = flats.filter((x) => x.drop).length;
    const best = Math.max(...drops.map((d) => Math.abs(d.drop.rel)));
    res.push({ key: k, flats, nDrops, best, score: nDrops * 10 + best * 10 });
  }
  return res.sort((a, b) => b.score - a.score);
}
// signaalid teistele skriptidele: id -> {drop: {first,last,rel}|null, sib: [teiste langenud korterite id-d samas majas]}
function signals() {
  const out = new Map();
  const kd = rd('kaavee_drops.json', { items: [] });
  const sale = [...rd('kv_sale.json'), ...rd('kv_sale_harju.json')];
  const byB = new Map(); const dropById = new Map();
  for (const x of kd.items) if (x.platform === 'KV' && x.status === 'ACTIVE' && x.priceInfo && x.priceInfo.rel <= -MIN_DROP) dropById.set(String(x.listingId), x);
  for (const s of sale) {
    if (!s.area || !s.price || s.price < 1000 || !s.rooms) continue; // price<1000: kohatäide (nt 1 €)
    const yr = +((s.details || '').match(/ehitusaasta (\d{4})/) || [])[1] || 0;
    if (/\buus\b/i.test(s.details || '') && yr >= 2024) continue;
    const k = bld(s.address); if (!k) continue;
    if (!byB.has(k)) byB.set(k, []);
    byB.get(k).push(s);
  }
  for (const [k, list] of byB) {
    const small = list.length <= MAX_BLD;
    const dr = list.filter((s) => { const d = dropById.get(String(s.id)); return d && Math.abs(d.price - s.price) <= 1; });
    for (const s of list) {
      const d = dropById.get(String(s.id));
      const own = d && Math.abs(d.price - s.price) <= 1 ? d.priceInfo : null;
      const sib = small ? dr.filter((o) => String(o.id) !== String(s.id) && Math.abs(o.area / s.area - 1) <= AREA_TOL).map((o) => String(o.id)) : [];
      if (own || sib.length) out.set(String(s.id), { drop: own, sib });
    }
  }
  return out;
}
const sig = (r) => r.key + '#' + r.flats.map((f) => f.id + ':' + f.price).sort().join(',');

function line(f) {
  const base = `${f.address.split(',').slice(0, 1)[0]}: ${f.rooms ? f.rooms + ' tuba, ' : ''}${String(f.area).replace('.', ',')} m², ${eur(f.price)} (${eur(f.price / f.area)}/m²)`;
  const d = f.drop ? `; hind langenud ${eur(f.drop.first)} → ${eur(f.drop.last)} (−${pct(f.drop.rel)}) [Kaavee]` : '; hinnalangust ≥ 3% Kaavee andmetes pole';
  return `${base}${d}\n  ${f.url}`;
}

function daily() {
  const sent = new Set(rd('sama_maja_saadetud.json', []));
  const res = analyse().filter((r) => !sent.has(sig(r)));
  const outF = path.join(D, 'sama_maja_email.txt');
  try { fs.unlinkSync(outF); } catch (e) { /* pole */ }
  const top = res.slice(0, 10);
  fs.writeFileSync(path.join(D, 'sama_maja_sigs.json'), JSON.stringify(top.map(sig)));
  if (!top.length) { console.log('Uusi sama maja langusi pole.'); return; }
  const L = [`Sama maja hinnalangused: ${top.length} maja`, ''];
  L.push('Majad, kus vähemalt ühe korteri hind on langenud ja samas majas on müügil veel sarnase suurusega (±30 % pinda) korter. Kauplemisidee: näita ühe omaniku hinnalangust teisele. Hinnamuutused: Kaavee (kaavee.flodur.ee), hinnad ja pinnad: kv.ee. Kuulutused ilma korteri numbrita võivad olla ka sama korteri korduskuulutused või teisest trepikojast, kontrolli enne helistamist.', '');
  top.forEach((r, i) => {
    L.push(`${i + 1}. ${r.flats[0].address.split(',').slice(0, 1)[0].replace(/-\d+\w*$/, '')}, ${r.flats[0].address.split(',').slice(1).join(',').trim()} - langenud: ${r.nDrops}, müügil sarnaseid: ${r.flats.length}`);
    r.flats.forEach((f) => L.push('  ' + line(f).replace(/\n  /, '\n    ')));
    L.push('');
  });
  fs.writeFileSync(outF, L.join('\n'));
  console.log('Kiri:', top.length, 'maja ->', outF);
}
function mark() {
  const sent = new Set(rd('sama_maja_saadetud.json', []));
  rd('sama_maja_sigs.json', []).forEach((s) => sent.add(s));
  fs.writeFileSync(path.join(D, 'sama_maja_saadetud.json'), JSON.stringify([...sent]));
  console.log('Märgitud:', sent.size);
}
module.exports = { signals, bld };
const a = require.main === module ? process.argv[2] : null;
if (!require.main || require.main !== module) { /* moodul */ } else if (a === '--fetch') fetchAll(); else if (a === '--daily') daily(); else if (a === '--mark-sent') mark();
else console.log('Kasutus: --fetch | --daily | --mark-sent');
