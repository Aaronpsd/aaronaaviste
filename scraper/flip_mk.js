#!/usr/bin/env node
// Flipivõimalused Mustamäel ja Kristiines (2-4 tuba): alghind, remont, lõpphind. Kasutus: node scraper/flip_mk.js -> data/flip_mk_email.txt
const fs = require('fs'); const path = require('path');
const { execFileSync } = require('child_process');
const T = require('./top3');
T.P.maxPrice = 300000; // hinnapiir tavalisest 100 000 €-st kõrgemale, sest Tallinna flipid on kallimad
const eur = (v) => Math.round(v).toLocaleString('et-EE') + ' €';
const pc = (v) => (v * 100).toFixed(0) + '%';
const status = (id) => { try { const r = JSON.parse(execFileSync('curl', ['-s', '-m', '30', `https://api.flodur.ee/kaavee/v1/deal/KV/${id}`], { encoding: 'utf8' })); return r; } catch (e) { return null; } };
const ev = T.evaluate();
let L = ev.flip.filter((x) => /Tallinn/.test(x.address) && /Mustamäe|Kristiine/.test(x.district + ' ' + x.address) && x.rooms >= 2 && x.rooms <= 4 && x.m.net > 0 && x.conf !== 'madal');
L.sort((a, b) => b.m.net - a.m.net);
const out = [];
for (const x of L) { const k = status(x.id); if (k && k.status && k.status !== 'ACTIVE') continue; x.k = k; out.push(x); if (out.length === 6) break; }
const R = [`Flipivõimalused Mustamäel ja Kristiines (2-4 toalised): ${out.length} objekti`, ''];
const mu = ev.flip.filter((x) => /Mustamäe/.test(x.district + ' ' + x.address) && /Tallinn/.test(x.address) && x.rooms >= 2 && x.rooms <= 4).sort((a, b) => b.m.net - a.m.net)[0];
const muLine = mu ? `Mustamäel on parim hinnatud puhaskasum ${eur(mu.m.net)} (${mu.address.split(',').slice(0, 2).join(',')}), seega Mustamäelt flipi ei leidnud; kõik allpool on Kristiines.` : 'Mustamäel remonti vajavaid 2-4 toalisi hinnatud ei leitud.';
R.push(muLine, '');
R.push(`Hinnatud kõik kv.ee müügikuulutused Mustamäel ja Kristiines, mis vajavad remonti (seisukord N või M); allpool on 6 suurima kasumiga objekti, mille hinnatud puhaskasum on positiivne. Alghind = küsitav hind kuulutuses. Ostuhind = küsitav hind miinus eeldatav kauplemisruum. Remont = pind × ${T.P.reno.mid} €/m² (seisukord keskmine) või × ${T.P.reno.full} €/m² (kuulutuse järgi vajab remonti) + ${pc(T.P.renoReserve)} reserv. Lõpphind = sama asumi remonditud korterite €/m² mediaan × pind, miinus ${pc(T.P.saleDiscount)} (tehinguhind jääb tavaliselt küsitud hinnast madalamaks). Mudeli oletused: ostukulud ${(T.P.buyCosts * 100).toFixed(1).replace('.', ',')}%, müügikulud ${(T.P.sellCosts * 100).toFixed(1).replace('.', ',')}%, ${T.P.flipMonths} kuud hoidmist (laenuintress ja KÜ), tulumaks ${pc(T.P.incomeTax)} kasumilt.`, '');
out.forEach((x, i) => {
  const m = x.m;
  R.push(`${i + 1}. ${x.address.split(',').slice(0, 3).join(',')}`);
  R.push(`   ${x.rooms} tuba, ${String(+x.area.toFixed(1)).replace('.', ',')} m², seisukord: ${x.cond === 'N' ? 'vajab remonti' : 'keskmine'}`);
  R.push(`   ${x.url}`);
  R.push(`   Alghind: ${eur(x.ask)} (${eur(x.perM2)}/m²); ostuhind pärast kauplemist ${eur(x.bid)}`);
  R.push(`   Remont: ${eur(m.reno)} + reserv ${eur(m.reserve)} = ${eur(m.reno + m.reserve)}`);
  R.push(`   Lõpphind: ${eur(m.arv)} (remonditud korterite mediaan ${eur(x.arvPerM2)}/m², ${x.arvN} võrdlust)`);
  R.push(`   Muud kulud: ostukulud ${eur(m.buy)}, hoidmine ${eur(m.hold)}, müügikulud ${eur(m.sellC)}; tulumaks ${eur(m.tax)}`);
  R.push(`   Puhaskasum: ${eur(m.net)} (${pc(m.pct)} kogukuludest), usaldusväärsus ${x.conf}`);
  const hp = x.k && x.k.priceInfo && x.k.priceInfo.rel <= -0.03 ? ` Hind on langenud ${eur(x.k.priceInfo.first)} → ${eur(x.k.priceInfo.last)} (Kaavee).` : '';
  R.push(`   Märkused: kuulutus on ${x.ageDays} päeva vana.${hp} ${m.net >= T.P.flipMinProfit && m.pct >= T.P.flipMinPct ? '' : 'Alla minimaalse kasumilävendi (12 000 €, 15%). '}Lõpphind on asumi mediaan, mikroasukoht ja tegelik remondiklass võivad seda oluliselt muuta; kontrolli võrdlusi käsitsi.`);
  R.push('');
});
fs.writeFileSync(path.join(__dirname, '..', 'data', 'flip_mk_email.txt'), R.join('\n'));
console.log(R.join('\n'));
