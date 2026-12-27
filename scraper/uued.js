#!/usr/bin/env node
// Uute kuulutuste "pärlid": hindab ainult täna/eile lisandunud kuulutusi (kv.ee id põhjal ≤ 2 päeva) kõigi strateegiate lõikes
// ja valib top 5. Mega-lävendit ei nõuta: näitab, kui lähedal lävendile iga uus kuulutus on.
// Kasutus: node scraper/uued.js  -> data/uued_email.txt
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const T = require('./top3');
const { P } = T;
const eur = (v) => Math.round(v).toLocaleString('et-EE') + ' €';
const pc = (v, d = 1) => (v * 100).toFixed(d).replace('.', ',') + '%';
const nm = (v, d = 1) => String(+v.toFixed(d)).replace('.', ',');
const LOC = /(^|[\s,.(])(küla|külas|alevik\w*)(?=[\s,.!)]|$)|autosõitu|km kaugusel|maakodu/i;
const locOK = (x) => !LOC.test(`${x.title} ${x.note}`) || LOC.test(x.address);
const MAXAGE = +process.env.UUED_MAXAGE || 2; // UUED_MAXAGE=365 -> top 5 kogu turult
const OUTFILE = process.env.UUED_OUT || 'uued_email.txt';
const isNew = (x) => x.ageDays <= MAXAGE;
const areaMismatch = (x) => { const m = String(x.title || '').match(/(\d{2,3}(?:[.,]\d+)?)\s*(?:m2|m²|ruutmeetrit)/i); if (!m) return null; const a = +m[1].replace(',', '.'); return Math.abs(a / x.area - 1) > 0.03 ? `kuulutuse pealkirjas ${nm(a)} m², andmetes ${nm(x.area)} m², kontrolli pinda` : null; };
const ev = T.evaluate();
const OWNER = process.env.UUED_OWNER === '1'; // ainult kuulutused, kus müüja märgib teksti sees otse omanikku / vahendustasuta
const OWNER_RE = /otse omanik|omanikult|omanik müüb|müüb omanik|vahendustasu(ta| puudub)|ilma vahendus|vahenduseta|ilma maakler|maakleri(ta| tasu(ta| puudub))|erakuulutus|eraisik/i;
const ownerOK = (x) => !OWNER || OWNER_RE.test(`${x.title} ${x.note} ${x.details}`);
const ok = (x) => isNew(x) && T.confOK(x) && locOK(x) && ownerOK(x);
const ratio = {
  lt: (x) => x.riskAdj / (x.cond === 'N' ? P.megaLTreno : P.megaLT),
  st: (x) => x.riskAdj / (x.m.area === 'Pärnu' ? P.megaSTParnu : P.megaST),
  flip: (x) => x.m.net / P.megaFlipProfit,
  direct: (x) => x.disc / P.megaDirectDisc,
};
const NAME = { lt: 'Pikaajaline üür', st: 'Lühiajaline üür', flip: 'Flip', direct: 'Otse edasimüük' };
const cands = [];
for (const x of ev.lt.filter(ok)) cands.push({ x, k: 'lt', r: ratio.lt(x) });
for (const x of ev.st.filter(ok)) cands.push({ x, k: 'st', r: ratio.st(x) });
for (const x of ev.flip.filter((y) => y.ok && ok(y) && y.cond !== 'N' && y.arvLevel === 'asum' && y.district !== 'Kesklinn')) cands.push({ x, k: 'flip', r: ratio.flip(x) }); // Kesklinn välja: kv.ee Kesklinn hõlmab ka Kitsekülat jm, asumi mediaan ei ole usaldusväärne
for (const x of ev.direct.filter((y) => y.ok && ok(y) && y.conf !== 'madal' && y.cond !== 'N' && y.disc <= 0.4)) cands.push({ x, k: 'direct', r: ratio.direct(x) });
cands.sort((a, b) => b.r - a.r);
const status = (id) => { try { return JSON.parse(execFileSync('curl', ['-s', '-m', '30', `https://api.flodur.ee/kaavee/v1/deal/KV/${id}`]).toString()).status || null; } catch (e) { return null; } };
const med = (a) => { const q = [...a].sort((x, y) => x - y); const m = q.length >> 1; return q.length % 2 ? q[m] : (q[m - 1] + q[m]) / 2; };
// konservatiivne kontroll pikaajalisele üürile: kõigi võrdlusüüride mediaan (pinda arvestamata) peab andma vähemalt 80% lävendist
const consLT = (x) => { const rc = T.rentComps(x); const rawX = T.clean.find((y) => y.id === x.id); const mAbs = med(rc.comps.map((c) => c.price)); const cm = T.ltModel(rawX, T.prep(rawX), mAbs, x.reno); return { mAbs, ry: cm.netY - x.premium / 100, n: rc.n }; };
const seen = new Set(); const top = [];
for (const c of cands) {
  if (seen.has(c.x.id)) continue;
  seen.add(c.x.id);
  if (c.k === 'lt') { c.cons = consLT(c.x); if (c.cons.ry < 0.8 * (c.x.cond === 'N' ? P.megaLTreno : P.megaLT)) continue; }
  const st = status(c.x.id);
  if (st && st !== 'ACTIVE') continue;
  top.push(c);
  if (top.length === 5) break;
}
const nNew = T.clean.filter((y) => T.ageDays(y) <= MAXAGE).length;
const ALL = MAXAGE > 30;
const L = [OWNER ? `Top ${top.length} diili otse omanikelt (kuulutuse tekstis märgitud "otse omanik", "omanikult" või "maakleri(ta)")` : ALL ? `Top ${top.length} diili üle Eesti (kõik kv.ee kuulutused, ${T.clean.length} hinnatud objekti)` : `Uute kuulutuste pärlid: top ${top.length} (${nNew} uut kuulutust)`, ''];
if (OWNER) L.push(`Sobivaid kuulutusi oli ${top.length}${top.length < 5 ? ', seetõttu on top ' + top.length + ', mitte top 5' : ''}; mega-lävendi (skoor vähemalt 1,0×) ületab neist ${top.filter((c) => c.r >= 1).length}. Hinnatud kõik kv.ee kuulutused, mille tekstis (pealkiri, märkus, üksikasjad) on müüja märkinud otse omaniku, vahendustasuta või maaklerita müüki. Müüja tüüpi kv.ee kuulutuse andmetes eraldi ei ole, seega põhineb valik ainult kuulutuse tekstil ega ole kinnitatud. Järjestus: skoor = näitaja jagatud mega-lävendiga (pikaajaline üür 3,5% risk. korr. netotootlus, remonti vajav 3,0%, lühiajaline 10%, flip 25 000 € puhaskasumit, otse edasimüük 30% alla turu); igast objektist on näidatud ainult parim strateegia.`);
else if (ALL) L.push(`Hinnatud kõik kv.ee kuulutused (${T.clean.length} objekti, vanad ja uued), mitte ainult uued. Järjestus: skoor = näitaja jagatud mega-lävendiga (pikaajaline üür 3,5% risk. korr. netotootlus, remonti vajav 3,0%, lühiajaline 10%, flip 25 000 € puhaskasumit, otse edasimüük 30% alla turu); igast objektist on näidatud ainult parim strateegia.`);
else L.push(`Uued kuulutused = kv.ee kuulutuse ID põhjal viimase ${MAXAGE} päeva jooksul lisandunud (ID põhjal hinnatud vanus võib päris vanusest väiksem olla). Täna analüüsiti ${T.clean.length} objekti, neist uusi ${nNew}. Järjestus: skoor = näitaja jagatud mega-lävendiga (pikaajaline üür 3,5% risk. korr. netotootlus, remonti vajav 3,0%, lühiajaline 10%, flip 25 000 € puhaskasumit, otse edasimüük 30% alla turu); skoor 1,00× või rohkem tähendab mega diili. Võrdlushinnad on kv.ee PAKUTAVAD hinnad, mitte tehinguhinnad.`, '');
if (!top.length) L.push('Täna ei leidunud uute hulgas ühtegi sobivat objekti.');
top.forEach((c, i) => {
  const x = c.x;
  L.push(`${i + 1}. ${x.address.split(',').slice(0, 3).join(',')}`);
  L.push(`   ${x.rooms ? x.rooms + ' tuba, ' : ''}${nm(x.area)} m², küsitav ${eur(x.ask)} (${eur(x.perM2)}/m²), pakutav hind läbirääkimistega ${eur(x.bid)} (−${pc(x.neg.neg)})`);
  L.push(`   ${x.url}`);
  L.push(`   Parim strateegia: ${NAME[c.k]}, skoor ${nm(c.r, 2)}× lävend${c.r >= 1 ? ' (mega diil)' : ''}`);
  if (c.k === 'lt' || c.k === 'st') L.push(`   Risk. korr. netotootlus ${pc(x.riskAdj)}, netotootlus ${pc(x.m.netY)}, ${c.k === 'lt' ? 'eeldatav üür ' + eur(x.rent) + '/kuus' : 'eeldatav käive ' + eur(x.m.rev) + '/aastas'}`);
  if (c.cons) L.push(`   Konservatiivne kontroll: kõigi ${c.cons.n} võrdlusüüri mediaan on ${eur(c.cons.mAbs)}/kuus (pinda arvestamata), selle üüriga risk. korr. netotootlus ${pc(c.cons.ry)}.`);
  if (c.k === 'flip') L.push(`   Remont ${eur(x.m.reno)}, müük pärast remonti ${eur(x.m.arv)} (${nm(x.arvPerM2 / 1, 0)} €/m², ${x.arvN} remonditud võrdlust samas asumis), puhaskasum ${eur(x.m.net)}. NB: võrdlus on asumi mediaan, mikroasukoht ja korteri seisukord võivad erineda, kontrolli käsitsi.`);
  if (c.k === 'direct') L.push(`   Turuväärtus ${eur(x.mvPrice)}, pakutav hind ${pc(x.disc, 0)} alla turu, puhaskasum ${eur(x.m.net)}`);
  L.push(`   Seisukord/risk: ${[...T.extras(x), x.cond === 'N' ? 'kuulutuse järgi vajab remonti' : null, x.district === 'Kesklinn' ? 'kv.ee Kesklinna alla kuulub ka Kitseküla jm, kontrolli täpset asumit ja võrdlusi käsitsi' : null, x.area < 25 ? 'väike pind (' + nm(x.area) + ' m²)' : null, areaMismatch(x)].filter(Boolean).join('; ') || 'kuulutuses märkimisväärseid riskilippe pole'}; usaldusväärsus ${x.conf}. Kontrolli enne helistamist: KÜ põhikiri, remondifond, laenud, üürilepingud, kütteviis.`);
  L.push('');
});
fs.writeFileSync(path.join(__dirname, '..', 'data', OUTFILE), L.join('\n'));
console.log(L.join('\n'));
