#!/usr/bin/env node
// Terviklik diilide otsija: LT, ST, flip ja otse edasimüük ühtses edetabelis + Kaavee hinnalanguse/sama maja signaal.
// Kasutus: node scraper/koond.js  -> kirjutab data/koond_email.txt
const fs = require('fs');
const path = require('path');
const T = require('./top3');
const { P } = T;
const eur = (v) => Math.round(v).toLocaleString('et-EE') + ' €';
const pc = (v, d = 1) => (v * 100).toFixed(d).replace('.', ',') + '%';
const nm = (v, d = 1) => String(+v.toFixed(d)).replace('.', ',');
const med = (a) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const ev = T.evaluate();
// kuulutuse pealkiri/märkus viitab külale/alevikule/kaugusele, kuigi aadress ütleb linn -> asukoht ebakindel, jätame välja
const LOC = /(^|[\s,.(])(küla|külas|alevik\w*)(?=[\s,.!)]|$)|autosõitu|km kaugusel|maakodu/i;
const locOK = (x) => !LOC.test(`${x.title} ${x.note}`) || LOC.test(x.address);
const ok = (x) => T.confOK(x) && locOK(x);
// ühtne skoor = näitaja / vastav mega-lävend
const ratio = {
  lt: (x) => x.riskAdj / (x.cond === 'N' ? P.megaLTreno : P.megaLT),
  st: (x) => x.riskAdj / (x.m.area === 'Pärnu' ? P.megaSTParnu : P.megaST),
  flip: (x) => x.m.net / P.megaFlipProfit,
  direct: (x) => x.disc / P.megaDirectDisc,
};
const NAME = { lt: 'Pikaajaline üür', st: 'Lühiajaline üür', flip: 'Flip', direct: 'Otse edasimüük' };
let cands = [];
for (const x of ev.lt.filter(ok)) cands.push({ x, k: 'lt', r: ratio.lt(x) });
for (const x of ev.st.filter(ok)) cands.push({ x, k: 'st', r: ratio.st(x) });
for (const x of ev.flip.filter((y) => y.ok && ok(y))) cands.push({ x, k: 'flip', r: ratio.flip(x) });
for (const x of ev.direct.filter((y) => y.ok && ok(y) && y.conf !== 'madal')) cands.push({ x, k: 'direct', r: ratio.direct(x) });
cands.sort((a, b) => b.r - a.r);
const seen = new Set(); const top = [];
for (const c of cands) { if (seen.has(c.x.id)) continue; seen.add(c.x.id); top.push(c); if (top.length === 5) break; }
const bestLT = ev.lt.filter(ok).sort((a, b) => b.riskAdj - a.riskAdj)[0];
const bestFlip = ev.flip.filter((y) => y.ok && ok(y)).sort((a, b) => b.riskAdj - a.riskAdj)[0];
module.exports = { top, bestLT, bestFlip, cands, ev, ratio, NAME };

const { execFileSync } = require('child_process');
const hist = {};
function history(x) {
  if (hist[x.id] !== undefined) return hist[x.id];
  try {
    const r = JSON.parse(execFileSync('curl', ['-s', '-m', '60', `https://api.flodur.ee/kaavee/v1/deal/KV/${x.id}`]).toString());
    const h = (r.history || []).filter((e) => e.price > 0).filter((e, i, a) => i === 0 || e.price !== a[i - 1].price);
    hist[x.id] = h.length > 1 ? h : null;
  } catch (e) { hist[x.id] = null; }
  return hist[x.id];
}
if (require.main === module) {
  const sigTxt = (x) => {
    const a = [];
    if (x.sg.drop) a.push(`hind langenud ${eur(x.sg.drop.first)} → ${eur(x.sg.drop.last)} (−${nm(Math.abs(x.sg.drop.rel) * 100)}%, Kaavee viimase 45 päeva aknas; kogu ajalugu võib olla pikem)`);
    if (x.sg.sib.length) a.push(`samas majas on veel ${x.sg.sib.length} sarnast korterit langenud hinnaga (Kaavee)`);
    const h = history(x);
    if (h) a.push('Kaavee täisajalugu: ' + h.map((e) => `${eur(e.price)} (${new Date(e.date).toISOString().slice(0, 10)})`).join(' → '));
    return a.length ? a.join('; ') : 'Kaavee hinnalangust ega sama maja langust pole';
  };
  const head = (x) => `${x.address.split(',').slice(0, 3).join(',')}\n   ${x.rooms ? x.rooms + ' tuba, ' : ''}${nm(x.area)} m², küsitav ${eur(x.ask)} (${eur(x.perM2)}/m²), pakutav hind läbirääkimistega ${eur(x.bid)} (−${pc(x.neg.neg)})\n   Kuulutuse andmed: ${x.details.split(',').slice(0, 5).join(',')}\n   ${x.url}`;
  const rentComps = (x) => {
    const rc = T.rentComps(x); const list = [...rc.comps].sort((a, b) => Math.abs(a.area - x.area) - Math.abs(b.area - x.area)).slice(0, 4);
    return `   Võrdlusüürid (kv.ee üürikuulutused, ${rc.n} võrdlust, mediaan ${nm(rc.perM2, 2)} €/m²):\n` + list.map((c) => `     ${c.address.split(',').slice(0, 2).join(',')}: ${nm(c.area)} m², üür ${eur(c.price)}/kuus (${nm(c.price / c.area, 2)} €/m²) ${c.url}`).join('\n');
  };
  const saleComps = (x, set, label) => {
    const rc = T.saleComps(T.clean.find((y) => y.id === x.id), set); const list = [...rc.comps].sort((a, b) => Math.abs(a.area - x.area) - Math.abs(b.area - x.area)).slice(0, 4);
    return `   ${label} (kv.ee müügikuulutused, ${rc.n} võrdlust, mediaan ${eur(rc.perM2)}/m²):\n` + list.map((c) => `     ${c.address.split(',').slice(0, 2).join(',')}: ${nm(c.area)} m², ${eur(c.price)} (${eur(c.price / c.area)}/m²) ${c.url}`).join('\n');
  };
  const L = ['Kinnisvara top 5 ja parimad pikaajalise üüri ja flipi diilid', ''];
  L.push('Selgitus: kõik objektid on kv.ee aktiivsed kuulutused hinnaga kuni 100 000 €. Järjestus on ühtne skoor = näitaja jagatud vastava mega-diili lävendiga (pikaajaline üür 3,5% risk. korr. netotootlus, remonti vajavatel korteritel (seisukord "vajab renoveerimist") 3,0%, lühiajaline 10%, flip 25 000 € puhaskasumit, otse edasimüük 30% alla turu). Hinnalangus (Kaavee) ja sama maja langus annavad skoorile väikese boonuse: läbirääkimisruumi +1 pp mõlema eest ning pikaajalise ja lühiajalise üüri tootlusele +0,2 pp, flipile ja edasimüügile +1 000 € puhaskasumit. Arvutusparameetrid: oma kapital 30%, laen 70% 4,5% 30 aastat, ostukulu 1,5%, müügikulu 3,5%. Võrdlushinnad on kv.ee kuulutuste PAKUTAVAD hinnad (mitte tehinguhinnad): tegelikke tehinguhindu meil objektide kaupa pole.', '');
  L.push('TOP 5 KÕIKIDE PARAMEETRITE PÕHJAL', '');
  top.forEach((c, i) => {
    const x = c.x;
    L.push(`${i + 1}. ${head(x)}`);
    L.push(`   Parim strateegia: ${NAME[c.k]}, skoor ${nm(c.r, 2)}× lävend`);
    if (c.k === 'lt' || c.k === 'st') L.push(`   Risk. korr. netotootlus ${pc(x.riskAdj)}, netotootlus ${pc(x.m.netY)}, ${c.k === 'lt' ? 'eeldatav üür ' + eur(x.rent) + '/kuus' : 'eeldatav käive ' + eur(x.m.rev) + '/aastas'}`);
    if (c.k === 'flip') L.push(`   Remont ${eur(x.m.reno)} (${x.m.renoCls}), müük pärast remonti ${eur(x.m.arv)}, puhaskasum ${eur(x.m.net)} (${pc(x.m.pct, 0)} väljamineku suhtes)`);
    if (c.k === 'direct') L.push(`   Turuväärtus ${eur(x.mvPrice)}, pakutav hind ${pc(x.disc, 0)} alla turu, puhaskasum ${eur(x.m.net)}`);
    L.push(`   Signaal: ${sigTxt(x)}`);
    L.push(`   Usaldusväärsus: ${x.conf}`);
    L.push('');
  });
  L.push('PARIM PIKAAJALISE ÜÜRI DIIL', '');
  { const x = bestLT; L.push(head(x)); L.push(`   Eeldatav üür ${eur(x.rent)}/kuus (${nm(x.rentPerM2, 2)} €/m²), netotootlus ${pc(x.m.netY)}, risk. korr. ${pc(x.riskAdj)}, laenumakse aastas ${eur(x.m.debt)}`); L.push(`   Signaal: ${sigTxt(x)}`); { const rc = T.rentComps(x); const inD = rc.comps.filter((c) => c.address.includes(x.district)).length; if (inD < rc.comps.length) L.push(`   Märkus: ${rc.n} võrdlusüürist ${inD} on samas asumis (${x.district}), ülejäänud on laiemast piirkonnast (${x.city}); päris üür võib erineda, kontrolli kohalikku nõudlust.`); }
  { const rc = T.rentComps(x); const rawX = T.clean.find((y) => y.id === x.id); const mAbs = med(rc.comps.map((c) => c.price)); const cm = T.ltModel(rawX, T.prep(rawX), mAbs, x.reno); L.push(`   Konservatiivne kontroll: kõigi ${rc.n} võrdlusüüri mediaan kuus on ${eur(mAbs)} (pinda arvestamata); selle üüriga oleks netotootlus ${pc(cm.netY)} (risk. korr. ${pc(cm.netY - x.premium / 100)}).`); }
  L.push(rentComps(x)); L.push(saleComps(x, ['N', 'M', 'R', 'P'], 'Võrdlusmüügid (sama piirkond, kõik seisukorrad)')); L.push(''); }
  L.push('PARIM FLIPI DIIL', '');
  { const x = bestFlip; L.push(head(x)); L.push(`   Remont ${eur(x.m.reno)} (${x.m.renoCls}), müük pärast remonti ${eur(x.m.arv)}, puhaskasum ${eur(x.m.net)}`); L.push(`   Signaal: ${sigTxt(x)}`); L.push(saleComps(x, ['R', 'P'], 'Remonditud võrdlusmüügid (müügihinna alus; müügihind arvutuses = mediaan × pind, miinus müügivahe ja mudeli korrektsioon)')); L.push(''); }
  fs.writeFileSync(path.join(__dirname, '..', 'data', 'koond_email.txt'), L.join('\n'));
  console.log(L.join('\n'));
}
