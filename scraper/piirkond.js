#!/usr/bin/env node
// Piirkonna (Tallinna asumite) parimad diilid: flip (ettevaatliku müügihinnaga), pikaajaline ja lühiajaline üür.
// Kasutus: node scraper/piirkond.js Mustamäe Kristiine  -> data/piirkond_email.txt
const fs = require('fs');
const path = require('path');
const T = require('./top3');
const DIST = process.argv.slice(2).length ? process.argv.slice(2) : ['Mustamäe', 'Kristiine'];
const e = (v) => Math.round(v).toLocaleString('et-EE') + ' €';
const nm = (v, d = 1) => String(+v.toFixed(d)).replace('.', ',');
const pc = (v, d = 1) => nm(v * 100, d) + '%';
const med = (a) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const inD = (x) => x.city === 'Tallinn' && DIST.includes(x.district);
const LOC = /(^|[\s,.(])(küla|külas|alevik\w*)(?=[\s,.!)]|$)|autosõitu|km kaugusel|maakodu/i;
const locOK = (x) => !LOC.test(`${x.title} ${x.note}`) || LOC.test(x.address);
T.P.maxPrice = 300000;
const { execFileSync } = require('child_process');
const dealC = {};
function deal(id) {
  if (dealC[id] === undefined) { try { dealC[id] = JSON.parse(execFileSync('curl', ['-s', '-m', '60', `https://api.flodur.ee/kaavee/v1/deal/KV/${id}`]).toString()); } catch (er) { dealC[id] = null; } }
  return dealC[id];
}
const isBooked = (id) => { const d = deal(id); return !d || d.status !== 'ACTIVE'; };
const histTxt = (id) => {
  const d = deal(id); if (!d || !d.history) return 'Kaavee ajalugu pole kättesaadav';
  const h = d.history.filter((x) => x.price >= 5000).filter((x, i, a) => i === 0 || x.price !== a[i - 1].price);
  const first = new Date(d.history[0].date).toISOString().slice(0, 10);
  if (h.length < 2) return `Kaavee ajaloos (alates ${first}) hinnamuutusi pole`;
  return `Kaavee hinnaajalugu: ` + h.map((x) => `${e(x.price)} (${new Date(x.date).toISOString().slice(0, 10)})`).join(' → ') + ` (kokku −${nm((1 - h[h.length - 1].price / h[0].price) * 100)}%)`;
};
const AMBIG = (x) => DIST.some((d) => d !== x.district && new RegExp(d, 'i').test(`${x.title} ${x.note}`));
const NOTREADY = /renoveeritav|renoveerimise käigus|põhjalikul renov|valmib|täielikult renov(?!eeritud)/i;
const uniq = (arr) => { const seen = new Set(); return arr.filter((x) => { const k = `${x.district}|${x.area}|${x.price}`; if (seen.has(k)) return false; seen.add(k); return true; }); };
const ownRent = (x) => { const base = x.address.split(',')[0].replace(/-\d+\w*$/, '').toLowerCase(); return T.rentAll.some((r) => r.address.split(',')[0].replace(/-\d+\w*$/, '').toLowerCase() === base && Math.abs(r.area - x.area) < 0.6); };
const pool = T.clean.filter((x) => inD(x) && locOK(x) && !AMBIG(x));
const ev = T.evaluate(pool);
const band = (x) => x.area >= 35 && x.area <= 70;
const stat = {};
for (const d of DIST) {
  const L = uniq(T.clean.filter((x) => x.city === 'Tallinn' && x.district === d && band(x) && !NOTREADY.test(`${x.title} ${x.note}`)));
  const r = uniq(T.rentAll.filter((x) => x.address.includes(d) && band(x)).map((x) => ({ ...x, district: d })));
  stat[d] = { R: med(L.filter((x) => ['R', 'P'].includes(x.cond)).map((x) => x.price / x.area)), N: med(L.filter((x) => x.cond === 'N').map((x) => x.price / x.area)), rent: med(r.map((x) => x.price / x.area)), nR: L.filter((x) => ['R', 'P'].includes(x.cond)).length, nN: L.filter((x) => x.cond === 'N').length, nRent: r.length };
}
// flip konservatiivse müügihinnaga
const flips = [];
for (const x of pool.filter((y) => ['N', 'M'].includes(y.cond) && y.area >= 28 && y.area <= 80 && y.price <= 200000 && y.price >= 30000)) {
  const pr = T.prep(x); const m = T.flipModel(x, pr, stat[x.district].R); flips.push({ x, pr, m });
}
flips.sort((a, b) => b.m.net - a.m.net);
const pick = (arr, f = (v) => v) => { const out = []; for (const v of arr) { const x = f(v); if (isBooked(x.id)) continue; out.push(v); if (out.length === 3) break; } return out; };
const fl = pick(flips, (v) => v.x);
const confOK = (x) => T.confOK(x);
const lt = pick(T.rankLT(ev.lt).filter(confOK).filter((x) => !ownRent(x)));
const st = pick(T.rankLT(ev.st).filter(confOK).filter((x) => !ownRent(x)));
const sg = (x) => { const s = T.evaluate([x]); return null; };
const SIGS = require('./sama_maja').signals();
const sigTxt0 = (id) => { const s = SIGS.get(String(id)); if (!s) return 'Kaavee hinnalangust ega sama maja langust pole'; const a = []; if (s.drop) a.push(`hind langenud ${e(s.drop.first)} → ${e(s.drop.last)} (−${nm(Math.abs(s.drop.rel) * 100)}%, Kaavee viimase 45 päeva aknas)`); if (s.sib.length) a.push(`samas majas on veel ${s.sib.length} sarnane korter langenud hinnaga (Kaavee)`); return a.join('; '); };
const sigTxt = (id) => { const sb = SIGS.get(String(id)); const sib = sb && sb.sib.length ? `; samas majas on veel ${sb.sib.length} sarnane korter langenud hinnaga (Kaavee)` : ''; return histTxt(id) + sib; };
const info = (x) => `${x.address.split(',').slice(0, 2).join(',')}\n   ${x.rooms ? x.rooms + ' tuba, ' : ''}${nm(x.area)} m², küsitav ${e(x.price)} (${e(x.price / x.area)}/m²)\n   Kuulutuse andmed: ${x.details.split(',').slice(0, 5).join(',')}\n   ${x.url}`;
const nearest = (arr, area, n = 4) => [...arr].sort((a, b) => Math.abs(a.area - area) - Math.abs(b.area - area)).slice(0, n);
const typical = (arr, area, n = 4) => {
  arr = arr.filter((c) => !isBooked(c.id)); const f = arr.filter((c) => Math.abs(c.area / area - 1) <= 0.2); const m = med(f.map((c) => c.price / c.area)); return f.sort((a, b) => Math.abs(a.price / a.area - m) - Math.abs(b.price / b.area - m)).slice(0, n); };
const L = [`Mustamäe ja Kristiine parimad diilid (flip, pikaajaline ja lühiajaline üür)`, ''];
L.push('Selgitus: kõik objektid on kv.ee aktiivsed kuulutused (hind kuni 300 000 €) asumites ' + DIST.join(' ja ') + '. Kõik hinnad on PAKUTAVAD hinnad, mitte tehinguhinnad. Arvutusparameetrid: oma kapital 30%, laen 70% 4,5% 30 aastat, ostukulu 1,5%, müügikulu 3,5%, läbirääkimisruum 4% baas, pluss lisad kuulutuse üleval oleku aja, hinnalanguse ja sama maja languse eest (põhjendus on iga objekti juures). Kuulutused, mis on Kaavee järgi broneeritud (BOOKED) või mitteaktiivsed, on välja jäetud. Üleval oleku aega ei näita kirjas: täpne hinnaajalugu on Kaavee andmetes.', '');
L.push('TURU RAAM (kv.ee pakkumised, 35–70 m² korterid)');
for (const d of DIST) L.push(`  ${d}: renoveeritud/premium ${e(stat[d].R)}/m² (${stat[d].nR} kuulutust), remonti vajav ${e(stat[d].N)}/m² (${stat[d].nN} kuulutust), üür ${nm(stat[d].rent)} €/m² (${stat[d].nRent} üürikuulutust)`);
L.push('');
L.push('PARIMAD FLIPID', '');
L.push(`Müügihind pärast remonti = asumi renoveeritud/premium mediaan €/m² × pind, miinus 4% müügivahe. Remont 450 €/m² (keskmine seisukord) või 700 €/m² (remonti vajav) pluss 12% reserv.`, '');
fl.forEach(({ x, pr, m }, i) => {
  L.push(`${i + 1}. ${info(x)}`);
  L.push(`   Pakutav hind läbirääkimistega ${e(pr.bid)} (−${pc(pr.ng.neg)}${pr.ng.why.length ? ': baas 4% + ' + pr.ng.why.map((w) => w.replace(/üleval ~\d+ päeva \([^)]*\)/, 'kuulutus on oluliselt kauem müügil kui piirkonna mediaan')).join('; ') : ''}), remont ${e(m.reno)}, müük pärast remonti ${e(m.arv)} (${e(stat[x.district].R)}/m²), puhaskasum ${e(m.net)} (${pc(m.pct, 0)} väljamineku suhtes)`);
  L.push(`   Signaal: ${sigTxt(x.id)}`);
  const comps = typical(uniq(T.clean.filter((y) => y.district === x.district && y.city === 'Tallinn' && ['R', 'P'].includes(y.cond) && y.id !== x.id && !NOTREADY.test(`${y.title} ${y.note}`))), x.area);
  L.push(`   Võrdlusmüügid (renoveeritud/premium korterid asumis ${x.district}, pind ±20%, mediaanile lähimad ${comps.length}; kv.ee pakutav hind):`);
  comps.forEach((c) => L.push(`     ${c.address.split(',').slice(0, 2).join(',')}: ${nm(c.area)} m², ${e(c.price)} (${e(c.price / c.area)}/m²) ${c.url}`));
  L.push('');
});
L.push('PARIMAD PIKAAJALISE ÜÜRI DIILID', '');
lt.forEach((x, i) => {
  L.push(`${i + 1}. ${info({ ...x, price: x.ask, details: x.details, url: x.url, ageDays: x.ageDays })}`);
  L.push(`   Pakutav hind läbirääkimistega ${e(x.bid)}, eeldatav üür ${e(x.rent)}/kuus (${nm(x.rentPerM2, 2)} €/m²), netotootlus ${pc(x.m.netY)}, risk. korr. ${pc(x.riskAdj)}, laenumakse aastas ${e(x.m.debt)}`);
  L.push(`   Signaal: ${sigTxt(x.id)}`);
  const rc = T.rentComps(T.clean.find((y) => y.id === x.id));
  L.push(`   Võrdlusüürid (kv.ee üürikuulutused, ${rc.n} võrdlust, mediaan ${nm(rc.perM2, 2)} €/m²):`);
  nearest(rc.comps, x.area).forEach((c) => L.push(`     ${c.address.split(',').slice(0, 2).join(',')}: ${nm(c.area)} m², üür ${e(c.price)}/kuus (${nm(c.price / c.area, 2)} €/m²) ${c.url}`));
  L.push('');
});
L.push('PARIMAD LÜHIAJALISE ÜÜRI DIILID', '');
st.forEach((x, i) => {
  L.push(`${i + 1}. ${info({ ...x, price: x.ask })}`);
  L.push(`   Pakutav hind läbirääkimistega ${e(x.bid)}, eeldatav keskmine ööhind ${e(x.m.adr)}, täituvus ${pc(x.m.occ, 0)}, käive ${e(x.m.rev)}/aastas, netotootlus ${pc(x.m.netY)}, risk. korr. ${pc(x.riskAdj)}, usaldusväärsus ${x.conf} (ööhind põhineb Booking.com andmetel piirkonnale ${x.m.area}, ${x.m.n} majutuskohta)`);
  L.push(`   Signaal: ${sigTxt(x.id)}`);
  L.push('');
});
fs.writeFileSync(path.join(__dirname, '..', 'data', 'piirkond_email.txt'), L.join('\n'));
console.log(L.join('\n'));
