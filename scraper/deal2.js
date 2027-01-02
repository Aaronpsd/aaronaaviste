#!/usr/bin/env node
// Uued diilireeglid (asendavad mega diili senised lävendid). Kasutus:
//   node scraper/deal2.js --preview   -> trükib: mitu läbis, 5 parimat, 5 napilt välja jäänut (ei saada midagi)
//   node scraper/deal2.js --daily     -> kirjutab data/mega_email.txt (kui on uusi diile) + data/mega_ids.json
//   node scraper/deal2.js --mark-sent -> lisab data/saadetud_diilid.csv (sama fail, mida report.js --mark-sent kasutab)
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const T = require('./top3');
const { P } = T;
const D = path.join(__dirname, '..', 'data');

// ===================== REEGLID =====================
const R = {
  excludeLastFloor: false,
  tallinn: { maxPrice: 100000, minNet: 0.05 },
  johvi: { maxPrice: 15000, minNet: 0.10 },
  minDisc: 0.20, // küsihinna €/m² vähemalt 20% alla võrdlusmediaani
  areaTol: 0.25,
  minComps: 5,
  flipMinProfit: 15000, flipSale: 0.05, // müügihind = renoveeritud võrdluste mediaan miinus 5%
  flipReno: { N: 700, M: 450 }, flipRenoReserve: 0.12, flipMonths: 6, holdUtil: 50,
  buy: 0.015, sell: 0.035,
  ltReno: 250, // €/m² remonti vajava kortero üürikõlbulikuks tegemiseks
  kuPerM2: 1.2, // KÜ haldus + remondifond omaniku osa, €/m²/kuus
  insurance: 100, landTax: 60, upkeep: 0.01, // maamaks €/aastas (eeldus), jooksev remont 1% ostuhinnast aastas
  vacancyMonths: 1,
};
const eur = (v) => Math.round(v).toLocaleString('et-EE') + ' €';
const pc = (v, d = 1) => (v * 100).toFixed(d).replace('.', ',') + '%';
const nm = (v, d = 1) => String(+v.toFixed(d)).replace('.', ',');
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// ===================== OMADUSED =====================
const text = (x) => `${x.title} ${x.note} ${x.details}`;
const btype = (x) => { const d = x.details || ''; return /paneel/i.test(d) ? 'paneel' : /puitmaja|palkmaja/i.test(d) ? 'puit' : /kivimaja|telliskivi|monoliit|silikaat|plokk/i.test(d) ? 'kivi' : null; };
const era = (y) => (!y ? null : y < 1960 ? 'a' : y < 1990 ? 'b' : y < 2010 ? 'c' : 'd');
const cls = (x) => (x.cond === 'N' ? 'N' : x.cond === 'M' ? 'M' : 'R');
const condLabel = (x) => (x.cond === 'N' ? 'vajab remonti' : x.cond === 'R' || x.cond === 'P' ? (/renov|remont|uuenda|valmis|heas\s+korras|korda\s+tehtud|uus\s+(köök|torustik|elektri|põrand|viimistlus)/i.test(`${x.title} ${x.note} ${x.details}`) ? 'renoveeritud/heas korras' : 'renoveeritud/heas korras (tuletatud atribuudist "uus", ei ole kinnitatud)') : /keskmises\s+seisukorras|rahuldav|\bkorras\b|san\.?\s*remont|kosmeetiline|vajab\s+kosmeet/i.test(`${x.title} ${x.note} ${x.details}`) ? 'keskmine' : 'kuulutuses puudub (arvutuses eeldatud keskmine)');
const floors = (x) => { const m = /Korrus\s+(-?\d+)\s*\/\s*(\d+)/i.exec(x.details || ''); return m ? { f: +m[1], of: +m[2] } : null; };
const TALLINN_GROUPS = [['Lasnamäe', 'Mustamäe', 'Haabersti', 'Põhja-Tallinn', 'Kristiine'], ['Kesklinn', 'Kristiine', 'Põhja-Tallinn'], ['Nõmme', 'Pirita', 'Haabersti', 'Mustamäe']];
const similarDistricts = (x) => { const s = new Set([x.district]); TALLINN_GROUPS.filter((g) => g.includes(x.district)).forEach((g) => g.forEach((d) => s.add(d))); return s; };
const IDA = /^(Jõhvi|Kohtla-Järve|Narva|Sillamäe|Kiviõli|Ahtme)$/i;
const region = (x) => (x.city === 'Tallinn' ? 'tallinn' : x.city === 'Jõhvi' ? 'johvi' : null);

// ===================== RISKID KUULUTUSE TEKSTIS =====================
const RISKS = [
  ['KÜ laen/võlg', /(kü|korteri(ü|u)histu|ühistu)[^.]{0,60}(laen|võlg)|remondilaen|laenu\s+(jääk|kohustus)|võlgnevus/i, /(laenu(ta| ei ole| puudub)|võlgadeta|võlgnevust?\s+(ei\s+ole|pole)|võlgnevusi\s+ei)/i],
  ['plaanitud renoveerimine', /(renoveerimine|kapitaalremont|fassaadi\w*|katuse\w*|torustiku\w*)[^.]{0,50}(plaanit|tulemas|ees\s+ootamas|eelseisev)|plaanitav\w*\s+(renov|remont)|ühistu\s+plaanib/i, null],
  ['üürnik sees', /üür\s+väljaostuga|üürnik\w*\s+(elab|sees)|üürilepinguga|üüritud\b|üüritulu\w*|üüritoot\w*|üüriinvestor\w*|üürikasum|investorile/i, /üürnikud?\s+puuduvad/i],
  ['maamaja/küla', /maamaj\w*|maakodu|autosõitu|\bküla(s)?\b/i, null],
  ['ahiküte', /tahke\s+k[üu]tus|ahi-?k[üu]t|ahjuk[üu]t|\bahjuga\b|puuk[üu]t|kaminak[üu]t|\bahi\b/i, null],
  ['puudub iseseisev liitumine', /puudub\s+iseseisev|iseseisev\w*\s+liitumi\w*\s+puudub|ei\s+ole\s+iseseisv/i, null],
  ['mitu eluruumi/mitte-korter', /kaks\s+(sisustatud\s+)?\w*\s*eluruumi|kaks\s+eraldiseisvat\s+korterit|korterit\s+ühe\s+(tervikliku\s+)?omandina|eraldi\s+sissepääsuga\s+soodne\s+pind|äripind|büroopind|ärikorter/i, null],
  ['avariiline/niiskus', /avariiline|avarii|lagunenud|laguneb|varisemis|hallitus|niiskuskahjust|veekahjust|lekkiv/i, null],
  ['seadustamata ümberehitus', /planeeringut\s+on\s+muudetud|seadustamata|kooskõlastamata|ebaseaduslik|legaliseer|ümberehitus(?!ta)/i, /ümberehitus(ed)?\s+(on\s+)?seadustatud|seadustatud/i],
];
function riskHits(x) {
  const t = text(x); const hits = [];
  for (const [name, re, neg] of RISKS) if (re.test(t) && !(neg && neg.test(t))) hits.push(name);
  const m = /(\d{2,3}(?:[.,]\d+)?)\s*(?:m2|m²|ruutmeetrit)/i.exec(String(x.title || ''));
  if (m) { const a = +m[1].replace(',', '.'); if (Math.abs(a / x.area - 1) > 0.03) hits.push(`pind: pealkirjas ${nm(a)} m², andmetes ${nm(x.area)} m²`); }
  const km = /köök\s*(\d{1,3}(?:[.,]\d+)?)\s*(?:m2|m²)/i.exec(text(x)); if (km && Math.abs(+km[1].replace(',', '.') / x.area - 1) < 0.03) hits.push('pind kahtlane: köök ' + nm(+km[1].replace(',', '.')) + ' m² on sama mis kogupind');
  return hits;
}

// ===================== VÕRDLUSED =====================
const SALE = T.clean.filter((y) => !y.excl && y.price >= 3000);
const RENT = T.rentAll;
function saleComps(x, want) { // want: seisukorraklassid, nt ['N'] või ['R']
  const base = SALE.filter((y) => y.id !== x.id && want.includes(cls(y)) && y.rooms === x.rooms && Math.abs(y.area - x.area) / x.area <= R.areaTol
    && (!btype(x) || !btype(y) || btype(x) === btype(y)) && (era(x.year) === null || era(y.year) === null || era(x.year) === era(y.year)));
  const dd = (arr) => { const seen = new Set(); return arr.filter((y) => { const k = `${String(y.address).split(',')[0].toLowerCase().replace(/\b(tn|mnt|tee|pst|puiestee)\b\.?/g, '').replace(/[^a-zõäöüš0-9]+/g, ' ').trim()}|${y.district}|${Math.round(y.area)}|${(floors(y) || {}).f}`; if (seen.has(k)) return false; seen.add(k); return true; }); };
  const sub = (y) => { const p = String(y.address).split(',').map((z) => z.trim()); return p.length >= 4 && p[1] !== y.district && p[1] !== y.city ? p[1].toLowerCase() : null; };
  const tiers = [];
  if (sub(x)) tiers.push({ level: `alamasum (${sub(x)})`, conf: 'normaalne', pool: dd(base.filter((y) => y.city === x.city && y.district === x.district && sub(y) === sub(x))) });
  tiers.push({ level: 'asum', conf: 'normaalne', pool: dd(base.filter((y) => y.city === x.city && y.district === x.district)) });
  if (x.city === 'Tallinn') { const sd = similarDistricts(x); tiers.push({ level: 'sarnased asumid (' + [...sd].join(', ') + ')', conf: 'madalam', pool: dd(base.filter((y) => y.city === 'Tallinn' && sd.has(y.district))) }); }
  else tiers.push({ level: 'Ida-Virumaa linnad', conf: 'madalam', pool: dd(base.filter((y) => IDA.test(y.city))) });
  for (const t of tiers) if (t.pool.length >= R.minComps) { const v = t.pool.map((y) => y.price / y.area).sort((p, q) => p - q); return { n: t.pool.length, level: t.level, conf: t.conf, perM2: med(v), min: v[0], p25: v[Math.floor((v.length - 1) * 0.25)], comps: t.pool }; }
  return { n: tiers[tiers.length - 1].pool.length, level: null, conf: null, perM2: null, comps: [] };
}
function rentComps(x, minN = R.minComps) {
  const base = RENT.filter((y) => y.rooms === x.rooms && Math.abs(y.area - x.area) / x.area <= R.areaTol);
  const tiers = [{ level: 'asum', pool: base.filter((y) => y.city === x.city && y.district === x.district) }, { level: 'linn', pool: base.filter((y) => y.city === x.city) }];
  if (x.city !== 'Tallinn') tiers.push({ level: 'Ida-Virumaa linnad', pool: base.filter((y) => IDA.test(y.city)) });
  for (const t of tiers) if (t.pool.length >= minN) return { n: t.pool.length, level: t.level, rent: med(t.pool.map((y) => y.price)) };
  return null;
}

// ===================== MUDELID (küsihinnaga) =====================
function ltAt(x, price, rent) {
  const reno = cls(x) === 'N' ? R.ltReno * x.area : 0;
  const gross = rent * (12 - R.vacancyMonths);
  const costs = R.kuPerM2 * x.area * 12 + R.insurance + R.landTax + R.upkeep * price;
  const noi = gross - costs; const invest = price * (1 + R.buy) + reno;
  return { gross, ku: R.kuPerM2 * x.area * 12, upkeep: R.upkeep * price, noi, invest, reno, net: noi / invest };
}
function flipAt(x, price, arvM2) {
  const reno = R.flipReno[cls(x)] * x.area; const reserve = reno * R.flipRenoReserve;
  const arv = arvM2 * x.area * (1 - R.flipSale);
  const hold = T.loan(price, P.rate).monthlyInterest * R.flipMonths + R.kuPerM2 * x.area * R.flipMonths + R.holdUtil * R.flipMonths;
  const buy = price * R.buy; const sellC = arv * R.sell;
  return { reno, reserve, arv, hold, buy, sellC, profit: arv - sellC - price - buy - reno - reserve - hold };
}
function solve(f, lo, hi) { for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (f(mid) >= 0) lo = mid; else hi = mid; } return lo; }

// ===================== HINDAMINE =====================
function assess(x, relaxed = false) {
  const reg = region(x); const out = { x, reg, fails: [], warn: [] };
  const cap = R[reg].maxPrice;
  if (x.price > cap) { out.fails.push(`hind üle ${eur(cap)}`); return out; }
  const fl = floors(x);
  if (R.excludeLastFloor && fl && fl.f === fl.of) out.fails.push('viimane korrus'); // kasutaja 2027-01: viimane korrus EI välista (ainult märge)
  if (fl && fl.f <= 0) out.fails.push('0. korrus / soklikorrus');
  if (!fl) out.warn.push('korrus teadmata, kontrolli');
  if (/Kinnistu/i.test(x.details || '') && !/Korteriomand/i.test(x.details || '')) out.warn.push('omandivorm on kuulutuse järgi Kinnistu, mitte korteriomand: kontrolli, mida täpselt müüakse');
  const rh = riskHits(x); if (rh.length) out.risk = rh;
  const sc = saleComps(x, [cls(x)]);
  out.sc = sc;
  out.perM2 = x.price / x.area;
  if (!sc.perM2) { if (!relaxed) { out.fails.push(`võrdlusi alla ${R.minComps} (leitud ${sc.n})`); return out; } out.disc = null; out.warn.push(`müügivõrdlusi alla ${R.minComps} (leitud ${sc.n}), soodsust ei saa hinnata`); }
  else { out.disc = 1 - out.perM2 / sc.perM2; if (out.disc < R.minDisc && !relaxed) out.fails.push(`soodsus ${pc(out.disc, 0)} < 20%`); if (sc.conf === 'madalam') out.warn.push('usaldusväärsus madalam: võrdlused laiemast piirkonnast'); if (out.disc > 0.35) out.warn.push('soodsus üle 35%: tõenäoline andmeviga või halb võrdlus, kontrolli enne helistamist'); }
  // A) pikaajaline üür
  const rc = rentComps(x, relaxed ? 3 : R.minComps);
  if (rc && relaxed && rc.n < R.minComps) out.warn.push(`üürivõrdlusi vähe (${rc.n}), usaldusväärsus madalam`);
  if (rc) {
    const m = ltAt(x, x.price, rc.rent); out.lt = { ...m, rent: rc.rent, rentN: rc.n, rentLevel: rc.level, ok: m.net >= R[reg].minNet };
    out.lt.maxPrice = solve((p) => ltAt(x, p, rc.rent).net - R[reg].minNet, 1000, x.price * 3);
  }
  // B) flip (ainult Tallinn, ainult remonti vajav korter)
  if (reg === 'tallinn' && cls(x) !== 'R') {
    const rcp = saleComps(x, ['R']);
    if (rcp.perM2) {
      const m = flipAt(x, x.price, rcp.perM2);
      out.flip = { ...m, arvM2: rcp.perM2, arvN: rcp.n, arvLevel: rcp.level, arvConf: rcp.conf, ok: m.profit >= R.flipMinProfit && m.arv / x.price <= 2.2 };
      out.flip.maxPrice = solve((p) => flipAt(x, p, rcp.perM2).profit - R.flipMinProfit, 1000, x.price * 3);
    }
  }
  const strat = (out.lt && out.lt.ok) || (out.flip && out.flip.ok);
  if (!strat) out.fails.push('ei täida ei üüri- ega flipilävendit');
  // kauplemisvaruga tulemus (ainult info)
  try { const pr = T.prep(x); out.bid = pr.bid; out.neg = pr.ng.neg; } catch (e) { out.bid = null; }
  return out;
}

function readSent() {
  const f = path.join(D, 'saadetud_diilid.csv'); const m = new Map();
  if (fs.existsSync(f)) fs.readFileSync(f, 'utf8').split('\n').slice(1).forEach((l) => { const c = l.split(','); if (c[0]) m.set(c[0], +c[2]); });
  return m;
}
function kaavee(id) { try { return JSON.parse(execFileSync('curl', ['-s', '-m', '30', `https://api.flodur.ee/kaavee/v1/deal/KV/${id}`], { encoding: 'utf8' })); } catch (e) { return null; } }
const score = (a) => Math.max(a.lt && a.lt.ok ? a.lt.net / R[a.reg].minNet : 0, a.flip && a.flip.ok ? a.flip.profit / R.flipMinProfit : 0) * (1 + Math.min(a.disc, 0.35));

function run() {
  const cands = T.clean.filter((x) => region(x));
  const all = cands.map((x) => assess(x));
  const pass = all.filter((a) => !a.fails.length && !a.risk).sort((a, b) => score(b) - score(a));
  return { all, pass, cands };
}


// ===================== NAPILT VÄLJA JÄÄNUD (igapäevane eraldi kiri, ainult uued kv.ee kuulutused) =====================
function nearDaily(mark) {
  const f = path.join(D, 'near_seen.json'); const seen = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
  if (mark) { const ids = JSON.parse(fs.readFileSync(path.join(D, 'near_ids.json'), 'utf8')); ids.forEach((i) => { seen[i] = 1; }); fs.writeFileSync(f, JSON.stringify(seen)); console.log(`near_seen.json: ${Object.keys(seen).length}`); return; }
  const { all } = run(); const sent = readSent(); const out = [];
  for (const a of all) {
    const x = a.x; if (String(x.id).startsWith('c24-') || a.x.src === 'city24') continue;
    if (a.fails.some((q) => q.startsWith('hind üle')) || !a.sc || !a.sc.perM2 || a.disc === null || a.disc < 0.15) continue;
    if (sent.has(String(x.id)) || seen[x.id]) continue;
    const lt = a.lt ? a.lt.net / R[a.reg].minNet : 0; const fl = a.flip ? a.flip.profit / R.flipMinProfit : 0; const best = Math.max(lt, fl);
    const why = []; if (a.disc < R.minDisc) why.push(`soodsus ${pc(a.disc, 1)} (nõue 20%)`);
    if (a.risk) why.push('tekstis: ' + a.risk.join(', '));
    if (a.fails.includes('viimane korrus')) why.push('viimane korrus');
    if (best < 1) why.push(`strateegia ${Math.round(best * 100)}% lävendist (üür ${a.lt ? pc(a.lt.net) : 'n/a'}, flip ${a.flip ? eur(a.flip.profit) : 'n/a'})`);
    if (!why.length || best < 0.7) continue; // täielikult läbijad lähevad mega-kirja; väga kaugeid ei näita
    if (why.length > 2) continue;
    const k = kaavee(x.id); if (!k || k.status !== 'ACTIVE') continue;
    out.push({ a, why, k, s: best * (1 + a.disc) / why.length });
  }
  out.sort((p, q) => q.s - p.s); const top = out.slice(0, 6);
  if (!top.length) { console.log('Napilt välja jäänud uusi kuulutusi ei ole.'); return; }
  const L = [`Napilt filtrist välja jäänud: ${top.length} uut kv.ee kuulutust`, '', 'Need kuulutused jäid sinu reeglitest napilt alla (kv.ee, Kaavee staatus ACTIVE, hinnad kv.ee järgi, arvutused küsihinnaga, Tallinn kuni 100 000 €, viimane korrus ei välista). Igaühel on link ja kirjas on, mis lävend ei täitu. Kuulutuste täisteksti ei ole käsitsi läbi loetud: KÜ laenu, üürnikku ja seisukorda ei ole kinnitatud. Need kuulutused on kirjas ainult korra.', ''];
  top.forEach((o, i) => { const x = o.a.x; const fl2 = floors(x); const pi = o.k.priceInfo;
    L.push(x.url, `${i + 1}. ${String(x.address).split(',').slice(0, 2).join(',').trim()}, ${x.rooms} tuba, ${nm(x.area)} m², ${eur(x.price)} (${eur(o.a.perM2)}/m²), korrus ${fl2 ? fl2.f + '/' + fl2.of + (fl2.f === fl2.of ? ' (VIIMANE korrus)' : '') : 'teadmata'}`,
      `   Soodsus ${pc(o.a.disc, 1)} alla piirkonna mediaani ${eur(o.a.sc.perM2)}/m² (${o.a.sc.n} võrdlust).`,
      `   Ei täida: ${o.why.join('; ')}.`,
      `   Kaavee: ACTIVE${pi && pi.first ? `, esimene hind ${eur(pi.first)}, praegu ${eur(pi.last)}${pi.last !== x.price ? ` (kv.ee hind ${eur(x.price)}, arvutused kv.ee hinnaga)` : ''}` : ''}.`,
      ...(o.a.warn.length ? [`   Märkused: ${o.a.warn.join('; ')}.`] : []), '');
  });
  fs.writeFileSync(path.join(D, 'near_email.txt'), L.join('\n')); fs.writeFileSync(path.join(D, 'near_ids.json'), JSON.stringify(top.map((o) => String(o.a.x.id))));
  console.log(`near_email.txt: ${top.length} kuulutust`);
}

// ===================== PREVIEW =====================
function preview() {
  const { all, pass, cands } = run();
  const sent = readSent();
  const inRegion = all.filter((a) => !a.fails.some((f) => f.startsWith('hind üle')));
  const comps = inRegion.filter((a) => a.sc && a.sc.perM2);
  const disc = comps.filter((a) => a.disc >= R.minDisc);
  const noLast = disc.filter((a) => !a.fails.includes('viimane korrus'));
  const noRisk = noLast.filter((a) => !a.risk);
  console.log(`Tallinna/Jõhvi kuulutusi (puhastatud andmed): ${cands.length}`);
  console.log(`  hinnapiiri sees: ${inRegion.length}; ≥5 võrdlust: ${comps.length}; ≥20% alla mediaani: ${disc.length}; viimane korrus ei välista (jääb ${noLast.length}); tekstiriskideta: ${noRisk.length}; strateegialävend täidetud: ${pass.length}`);
  const show = (a, i) => {
    const x = a.x; const parts = [];
    if (a.lt) parts.push(`LT ${pc(a.lt.net)} (lävend ${pc(R[a.reg].minNet, 0)}${a.lt.ok ? ', OK' : ''})`);
    if (a.flip) parts.push(`Flip ${eur(a.flip.profit)} (lävend 15 000 €${a.flip.ok ? ', OK' : ''})`);
    console.log(`${i + 1}. ${x.address.split(',').slice(0, 3).join(',')} | ${x.rooms}t ${nm(x.area)} m² | ${eur(x.price)} (${eur(a.perM2)}/m²) | soodsus ${pc(a.disc, 0)} vs mediaan ${eur(a.sc.perM2)}/m² (${a.sc.n} võrdlust, ${a.sc.level}) | ${parts.join('; ')} | ${x.url}${a.warn.length ? ' | märkused: ' + a.warn.join('; ') : ''}${sent.has(x.id) ? ' | (varem saadetud)' : ''}`);
  };
  console.log('\n5 PARIMAT (kontrollimata Kaavee staatust ja kuulutuse teksti käsitsi):');
  pass.slice(0, 5).forEach(show);
  // napilt välja: täidab soodsuse, aga ei läbinud ühte (strateegia ≥80% lävendist / tekstirisk / viimane korrus)
  const near = [];
  for (const a of comps.filter((a) => a.disc >= R.minDisc * 0.75)) {
    const reasons = a.fails.filter((f) => !f.startsWith('soodsus')); const lowDisc = a.disc < R.minDisc;
    const ltR = a.lt ? a.lt.net / R[a.reg].minNet : 0; const fR = a.flip ? a.flip.profit / R.flipMinProfit : 0; const best = Math.max(ltR, fR);
    if (!a.fails.length && !a.risk) continue;
    const why = [];
    if (lowDisc) why.push(`soodsus ${pc(a.disc, 0)} jääb alla 20%`);
    if (a.fails.includes('viimane korrus')) why.push('viimane korrus');
    if (a.risk) why.push('tekstis: ' + a.risk.join(', '));
    if (best < 1 && best >= 0.75) why.push(`strateegia ${Math.round(best * 100)}% lävendist (LT ${a.lt ? pc(a.lt.net) : 'n/a'}, flip ${a.flip ? eur(a.flip.profit) : 'n/a'})`);
    else if (best < 0.75) continue;
    if (!why.length) continue;
    near.push({ a, why, s: best * (1 + a.disc) * (why.length === 1 ? 1.2 : 1) });
  }
  near.sort((p, q) => q.s - p.s);
  console.log('\n5 NAPILT VÄLJA JÄÄNUT:');
  near.slice(0, 5).forEach((n, i) => { const x = n.a.x; console.log(`${i + 1}. ${x.address.split(',').slice(0, 3).join(',')} | ${eur(x.price)} (${eur(n.a.perM2)}/m²) | soodsus ${pc(n.a.disc, 0)} | välja, sest: ${n.why.join('; ')} | ${x.url}`); });
  return { pass };
}

// ===================== PÄEVANE KIRI =====================
function daily() {
  const { pass, cands } = run(); const sent = readSent();
  const fresh = []; const skippedC24 = [];
  for (const a of pass) {
    if (a.x.src === 'city24') { skippedC24.push(a); continue; } // city24 aktiivsust ei saa pilvest kontrollida (Kaavee on ainult kv.ee jaoks)
    const prev = sent.get(a.x.id);
    if (prev !== undefined && !(a.x.price < prev)) continue; // sama korter uuesti ainult kui hind on langenud
    const k = kaavee(a.x.id);
    if (!k || !k.status) { console.log(`Välja jäetud: ${a.x.address}: Kaavee staatust ei leitud, aktiivsust ei saa kinnitada`); continue; }
    if (k.status !== 'ACTIVE') { console.log(`Välja jäetud: ${a.x.address}: Kaavee staatus ${k.status}`); continue; }
    const bk = (x) => String(x.address).split(',')[0].toLowerCase().replace(/\./g, '').replace(/[-/]\s*\d+[a-z]?$/, '').replace(/\s+/g, ' ').trim() + '|' + x.district;
    if (fresh.some((o) => bk(o.x) === bk(a.x) && floors(o.x) && floors(a.x) && floors(o.x).f === floors(a.x).f && Math.abs(o.x.area / a.x.area - 1) < 0.05)) { console.log(`Välja jäetud (tõenäoline duplikaat): ${a.x.address}`); continue; }
    a.kaavee = k; fresh.push(a); if (fresh.length === 5) break;
  }
  if (skippedC24.length) console.log(`city24 kandidaate (ei saadeta, aktiivsust ei saa kontrollida): ${skippedC24.length}: ` + skippedC24.slice(0, 5).map((a) => a.x.address.split(',')[0]).join('; '));
  if (!fresh.length) { console.log(`Mega diile ei ole. Analüüsitud ${cands.length} Tallinna/Jõhvi kuulutust, reeglid läbis ${pass.length} (neist kõik varem saadetud või mitteaktiivsed).`); return; }
  const f = fresh[0];
  const subject = `Mega diil: ${f.x.address.split(',').slice(0, 2).join(',')} – ${eur(f.x.price)}, ${pc(f.disc, 0)} alla turu${fresh.length > 1 ? ` (+${fresh.length - 1} veel)` : ''}`;
  const L = [];
  fresh.forEach((a, i) => L.push(...block(a, i + 1)));
  const twinBad = (a) => { const tw = [...T.excluded, ...T.clean].find((y) => !String(y.id).startsWith('c24-') && y.district === a.x.district && Math.abs(y.area / a.x.area - 1) < 0.01 && Math.abs(y.price / a.x.price - 1) < 0.005); if (!tw) return null; const rh = riskHits(tw); const fl = floors(tw); const sok = /sokli|keldri|kelder/i.test(`${tw.details} ${tw.title}`) || (fl && fl.f <= 0); const why = [tw.excl, ...rh, sok ? 'soklikorrus' : null].filter(Boolean); return why.length ? `${tw.url}: ${why.join(', ')}` : null; };
  const c24 = skippedC24.filter((a) => !readSent().has(a.x.id)).filter((a) => { const b = twinBad(a); if (b) console.log(`city24 kandidaat välja (kv.ee kaksik risk): ${a.x.address}: ${b}`); return !b; }).slice(0, 3);
  if (c24.length) {
    L.push('=== CITY24 KANDIDAADID: AKTIIVSUST EI SAANUD KONTROLLIDA (kontrolli ise city24 lehelt, kas kuulutus on aktiivne; kv.ee staatust (Kaavee) city24 jaoks ei ole; kuulutuse täistekst puudub, seega tekstiriske (KÜ laen, üürnik) on kontrollitud ainult pealkirja ja atribuutide järgi) ===', '');
    c24.forEach((a, i) => L.push(...block(a, 'C' + (i + 1))));
  }
  L.push(`Reeglid: Tallinn (küsihind kuni 100 000 €) või Jõhvi (kuni 15 000 €); küsihinna €/m² vähemalt 20% alla võrreldavate mediaani; viimane korrus ei välista (märgitakse kirjas); üüritootlus vähemalt 5% (Tallinn) / 10% (Jõhvi) või flipi puhaskasum vähemalt 15 000 € (ainult Tallinn). Arvutused on küsihinnaga. Täna analüüsiti ${cands.length} Tallinna/Jõhvi kuulutust.`);
  fs.writeFileSync(path.join(D, 'mega_email.txt'), `${subject}\n\n${L.join('\n')}`);
  fs.writeFileSync(path.join(D, 'mega_ids.json'), JSON.stringify(fresh.map((a) => ({ id: a.x.id, ask: a.x.price, strategy: (a.lt && a.lt.ok ? 'LT' : 'Flip') }))));
  console.log(`MEGA: ${fresh.length} diili. E-kiri valmis: data/mega_email.txt. ${subject}`);
}
function block(a, n) {
  const x = a.x; const fl = floors(x); const L = [];
  L.push(`${x.url}`);
  L.push(`${n}. ${String(x.address).split(',')[0].trim()}, ${x.district}${x.district !== x.city ? ', ' + x.city : ''}`);
  L.push(`   Küsihind ${eur(x.price)}, ${nm(x.area)} m², ${eur(a.perM2)}/m², ${x.rooms} tuba, korrus ${fl ? fl.f + '/' + fl.of + (fl.f === fl.of ? ' (VIIMANE korrus)' : '') : (/Korrus\s+(-?\d+)\b/.exec(x.details || '') ? /Korrus\s+(-?\d+)\b/.exec(x.details)[1] + ' (korruseid kokku ei ole teada, viimast korrust ei saa välistada)' : 'teadmata (kontrolli)')}, seisukord: ${condLabel(x)}${x.year ? ', ehitusaasta ' + x.year : ''}${btype(x) ? ', ' + btype(x) + 'maja' : ''}`);
  L.push(`   Piirkonna mediaan ${eur(a.sc.perM2)}/m² (${a.sc.n} võrdlust: ${a.sc.level}, sama tubade arv, pind ±25%, sama seisukorraklass); küsihind on ${pc(a.disc, 0)} alla mediaani. Võrdluste odavaim ${eur(a.sc.min)}/m², alumine veerand ${eur(a.sc.p25)}/m² (${a.perM2 <= a.sc.min ? 'küsihind on odavam kui kõik võrdlused' : a.perM2 <= a.sc.p25 ? 'küsihind on alumises veerandis' : 'küsihind on alumisest veerandist kõrgem, soodsus on pigem mediaani-põhine'}). Usaldusväärsus: ${a.sc.conf}.`);
  if (a.lt && a.lt.ok) L.push(`   Pikaajaline üür: üür ${eur(a.lt.rent)}/kuus (${a.lt.rentN} üürikuulutuse mediaan, ${a.lt.rentLevel}); aastaüür ${eur(a.lt.gross)} (${R.vacancyMonths} kuu vakants) miinus kulud ${eur(a.lt.ku + R.insurance + R.landTax + a.lt.upkeep)} (KÜ ${eur(a.lt.ku)}, kindlustus ${eur(R.insurance)}, maamaks ${eur(R.landTax)} eeldus, jooksev remont 1% ostuhinnast ${eur(a.lt.upkeep)}) = ${eur(a.lt.noi)}; investeering ${eur(a.lt.invest)} (ostuhind + 1,5% ostukulud${a.lt.reno ? ' + remont ' + eur(a.lt.reno) : ''}); netotootlus ${pc(a.lt.net)} (lävend ${pc(R[a.reg].minNet, 0)}).`);
  if (a.flip && a.flip.ok) L.push(`   Flip: müügihind ${eur(a.flip.arv)} (renoveeritud võrdluste mediaan ${eur(a.flip.arvM2)}/m², ${a.flip.arvN} võrdlust, miinus 5%); kulud: ostuhind ${eur(x.price)}, ostukulud ${eur(a.flip.buy)}, remont ${eur(a.flip.reno)} + 12% reserv ${eur(a.flip.reserve)}, hoidmine ${R.flipMonths} kuud ${eur(a.flip.hold)}, müügikulud ${eur(a.flip.sellC)}; puhaskasum enne tulumaksu ${eur(a.flip.profit)} (lävend ${eur(R.flipMinProfit)}).`);
  { const k = a.kaavee; const h = k && Array.isArray(k.history) ? k.history : []; const pi = k && k.priceInfo;
    if (pi && pi.first && h.length) { const act = h.filter((e) => e.status === 'ACTIVE' && e.price > 0); const inact = h.length - act.length; const days = act.length; const drops = act.filter((e, i) => i && e.price < act[i - 1].price).length; L.push(`   Hinnaajalugu (Kaavee): esimene hind ${eur(pi.first)}, praegu ${eur(pi.last)} (${pc(pi.rel, 0)}), ${drops} hinnalangust, ajaloos ${days} aktiivset päeva${inact ? ` (lisaks ${inact} päeva, mil kuulutus oli mitteaktiivne ehk turult ära)` : ''}.${days > 120 && drops === 0 ? ' NB: kaua turul ilma ühegi hinnalanguseta (müüja ei ole hinda langetanud, hind ei pruugi olla turuhind).' : ''}`); } }
  { const base = (y) => String(y.address).split(',')[0].toLowerCase().replace(/\./g, '').replace(/[-/]\s*\d+[a-z]?$/, '').replace(/\s+/g, ' ').trim(); const sib = T.clean.filter((y) => String(y.id) !== String(a.x.id) && y.city === a.x.city && y.district === a.x.district && base(y) === base(a.x) && y.area >= 15 && y.eurM2 > 1.8 * a.x.eurM2).sort((p, q) => p.eurM2 - q.eurM2)[0]; if (sib) L.push(`   NB: samas majas (${sib.url}) müüakse teist korterit hinnaga ${eur(sib.eurM2)}/m² (${nm(sib.area)} m², ${eur(sib.price)}), see korter on ${nm(sib.eurM2 / a.x.eurM2)} korda odavam €/m² kohta: kontrolli, kas tegu on tavalise korteriomandi ja elamispinnaga.`); }
  { const base2 = (y) => String(y.address).split(',')[0].toLowerCase().replace(/\./g, '').replace(/[-/]\s*\d+[a-z]?$/, '').replace(/\s+/g, ' ').trim(); const sim = T.clean.filter((y) => String(y.id) !== String(a.x.id) && y.city === a.x.city && y.district === a.x.district && base2(y) === base2(a.x) && y.area / a.x.area >= 0.6 && y.area / a.x.area <= 1.6 && y.eurM2 <= 1.1 * a.x.eurM2).sort((p, q) => p.eurM2 - q.eurM2)[0]; if (sim) L.push(`   NB: samas majas (${sim.url}) müüakse sarnase suurusega korterit sama või madalama €/m² hinnaga (${nm(sim.area)} m², ${eur(sim.price)}, ${eur(sim.eurM2)}/m²): soodsus piirkonna mediaani suhtes ei pruugi selle maja tasemel kehtida.`); }
  { const pv = readSent().get(String(a.x.id)); if (pv !== undefined && a.x.price < pv) L.push(`   NB: korduskiri, sama kuulutus saadeti varem hinnaga ${eur(pv)}, hind on nüüd ${eur(a.x.price)}.`); }
  if (a.bid) L.push(`   Kauplemisvaruga (info, ei loe lävendisse): ostuhind ~${eur(a.bid)} (−${pc(a.neg, 0)}).`);
  const maxes = [x.price]; if (a.lt && a.lt.ok) maxes.push(a.lt.maxPrice); if (a.flip && a.flip.ok) maxes.push(a.flip.maxPrice);
  const maxP = Math.min(x.price, Math.max(...maxes.slice(1)));
  const maxOk = Number.isFinite(maxP) && maxP > 0;
  if (maxOk) L.push(`   Maksimaalne pakkumine: ${eur(maxP)} (hind, mille juures strateegia lävend veel täitub; mitte üle küsihinna).`);
  L.push(`   Miks võib olla odav: ${[a.warn.length ? a.warn.join('; ') : null, 'põhjus ei selgu kuulutuse tekstist (vaata läbi: KÜ laen, plaanitud remont, üürnik, hoone seisukord)'].filter(Boolean).join('; ')}.`);
  L.push('   Küsimused müüjale: 1) Kui suured on KÜ igakuised kulud ja kas ühistul on laenu või plaanitud remonti? 2) Miks korterit müüakse ja kui kaua on see turul olnud, kas hinda on kokku lepitud? 3) Kas korter on tühi või elab seal üürnik, ja millal saab tutvuda?');
  L.push('');
  return L;
}
function markSent() {
  const f = path.join(D, 'mega_ids.json'); if (!fs.existsSync(f)) { console.log('pole mida märkida'); return; }
  const items = JSON.parse(fs.readFileSync(f, 'utf8')); const S = path.join(D, 'saadetud_diilid.csv');
  if (!fs.existsSync(S)) fs.writeFileSync(S, 'id,kuupäev,hind,strateegia\n');
  const today = new Date().toISOString().slice(0, 10);
  fs.appendFileSync(S, items.map((i) => `${i.id},${today},${i.ask},${i.strategy}`).join('\n') + '\n');
  console.log('lisatud saadetud_diilid.csv:', items.length);
}

// ===================== TOP 10 + TOP 10 (Tallinn) =====================
function top() {
  const { all } = run();
  const ok = all.filter((a) => a.reg === 'tallinn' && a.sc && a.sc.perM2 && !a.fails.some((f) => f.startsWith('hind üle') || f === 'viimane korrus') && !a.risk);
  const pick = (list, n) => { const out = []; for (const a of list) { const k = kaavee(a.x.id); if (k && k.status && k.status !== 'ACTIVE') continue; a.kaavee = k; out.push(a); if (out.length === n) break; } return out; };
  const lt = pick(ok.filter((a) => a.lt).sort((p, q) => q.lt.net - p.lt.net), 10);
  const fl = pick(ok.filter((a) => a.flip && a.flip.arv / a.x.price <= 2.2).sort((p, q) => q.flip.profit - p.flip.profit), 10);
  const head = (a) => { const x = a.x; const f = floors(x); return [x.url, `${x.address.split(',').slice(0, 3).join(',')}`, `   ${x.rooms} tuba, ${nm(x.area)} m², korrus ${f ? f.f + '/' + f.of : 'teadmata'}, seisukord: ${condLabel(x)}${x.year ? ', ehitusaasta ' + x.year : ''}; küsihind ${eur(x.price)} (${eur(a.perM2)}/m²), ${a.disc === null ? 'müügivõrdluste mediaani ei saa arvutada (võrdlusi ' + a.sc.n + ')' : pc(Math.abs(a.disc), 0) + ' ' + (a.disc >= 0 ? 'alla' : 'üle') + ' võrdluste mediaani ' + eur(a.sc.perM2) + '/m² (' + a.sc.n + ' võrdlust, ' + a.sc.level + ')'}${a.warn.length ? '; märkused: ' + a.warn.join('; ') : ''}`]; };
  const L = ['Top 10 pikaajalise üüri ja top 10 flipi diili Tallinnas', ''];
  L.push(`Hinnatud ${all.filter((a) => a.reg === 'tallinn' && !a.fails.some((f) => f.startsWith('hind üle'))).length} Tallinna kuulutust (küsihind kuni 100 000 €, vähemalt 5 võrdlust, viimane korrus ei välista, automaatne tekstiotsing ei leidnud kuulutusest märksõnu: KÜ laen/võlg, plaanitud renoveerimine, ahiküte, üürnik, avariiline/niiskus, seadustamata ümberehitus, pinna vastuolu). Arvutused on küsihinnaga. Soodsus ei ole siin lävend: näed ka diile, mis jäävad alla 20% soodsuse. Kuulutuse teksti ei ole käsitsi läbi loetud (osa kuulutuse tekstist on kv.ee otsingulehel lühendatud), seega kontrolli enne helistamist kuulutus ise läbi. Pikaajaline üür: netotootlus = (aastaüür 11 kuu eest − KÜ 1,2 €/m²/kuus − kindlustus 100 € − maamaks 60 € (eeldus) − jooksev remont 1% ostuhinnast) / (ostuhind + 1,5% ostukulud + remont 250 €/m² kui kuulutuse järgi vajab remonti); üür on tubade arvu ja pinna (±25%) järgi sarnaste üürikuulutuste mediaan (asum, vajadusel linn; tase on iga rea juures). Flip: müügihind = renoveeritud võrdluste mediaan (asum, vajadusel sarnased asumid) × pind − 5%; flipi nimekirjast on välja jäetud objektid, mille müügihind on üle 2,2× küsihinna (ebausaldusväärne); kulud: ostukulud 1,5%, remont 450 €/m² (seisukord keskmine) või 700 €/m² (vajab remonti) + 12% reserv, hoidmine 6 kuud (laenuintress 4,5% 70% laenult, KÜ, kommunaalid), müügikulud 3,5%; puhaskasum on enne tulumaksu.`, '');
  L.push('=== TOP 10 PIKAAJALINE ÜÜR (netotootlus) ===', '');
  lt.forEach((a, i) => { const h = head(a); L.push(h[0], `${i + 1}. ${h[1]}`, h[2], `   Üür ${eur(a.lt.rent)}/kuus (${a.lt.rentN} üürikuulutuse mediaan, ${a.lt.rentLevel}); aastaüür ${eur(a.lt.gross)}, kulud ${eur(a.lt.ku + R.insurance + R.landTax + a.lt.upkeep)}, netotulu ${eur(a.lt.noi)}; investeering ${eur(a.lt.invest)}; netotootlus ${pc(a.lt.net)} (lävend 5%: ${a.lt.net >= 0.05 ? 'täidetud' : 'ei täida'}); hind, mille juures 5% tootlus veel täitub: ${eur(a.lt.maxPrice)}${a.lt.maxPrice > a.x.price ? ' (küsihind on sellest madalam, st lävend täitub varuga)' : ''}.`, ''); });
  L.push('=== TOP 10 FLIP (puhaskasum) ===', '');
  fl.forEach((a, i) => { const h = head(a); L.push(h[0], `${i + 1}. ${h[1]}`, h[2], `   Müügihind ${eur(a.flip.arv)} (renoveeritud mediaan ${eur(a.flip.arvM2)}/m², ${a.flip.arvN} võrdlust: ${a.flip.arvLevel}, miinus 5%); kulud: ostukulud ${eur(a.flip.buy)}, remont ${eur(a.flip.reno)} + reserv ${eur(a.flip.reserve)}, hoidmine ${eur(a.flip.hold)}, müügikulud ${eur(a.flip.sellC)}; puhaskasum ${eur(a.flip.profit)} (lävend 15 000 €: ${a.flip.profit >= R.flipMinProfit ? 'täidetud' : 'ei täida'}); hind, mille juures 15 000 € kasum veel täitub: ${eur(a.flip.maxPrice)}${a.flip.maxPrice > a.x.price ? ' (küsihind on sellest madalam, st lävend täitub varuga)' : ''}.`, ''); });
  fs.writeFileSync(path.join(D, 'top10_email.txt'), L.join('\n'));
  console.log(L.join('\n'));
}
// ===================== VALIK: Jõhvi üür + Tallinna kapitaalremondi flip + Tallinna üür =====================
function valik() {
  const kOK = (a) => { const k = kaavee(a.x.id); if (k && k.status && k.status !== 'ACTIVE') return false; a.kaavee = k; return true; };
  const bkey = (x) => String(x.address).split(',')[0].toLowerCase().replace(/\./g, '').replace(/[-/]\s*\d+[a-z]?$/, '').replace(/\s+/g, ' ').trim() + '|' + x.district + '|' + (floors(x) ? floors(x).f : '?');
  const shown = [];
  const pickN = (list, n) => { const out = []; for (const a of list) { if (shown.some((o) => o.x.id !== a.x.id && bkey(o.x) === bkey(a.x) && Math.abs(o.x.area / a.x.area - 1) < 0.05)) continue; if (out.some((o) => bkey(o.x) === bkey(a.x) && Math.abs(o.x.area / a.x.area - 1) < 0.05)) continue; if (!kOK(a)) continue; out.push(a); shown.push(a); if (out.length === n) break; } return out; };
  const pool = T.clean.filter((x) => region(x)).map((x) => assess(x, true));
  const clean = (a) => !a.fails.some((f) => f.startsWith('hind üle') || f === 'viimane korrus') && !a.risk;
  const jo = pickN(pool.filter((a) => a.reg === 'johvi' && clean(a) && a.lt).sort((p, q) => q.lt.net - p.lt.net), 5);
  const flips = pickN(pool.filter((a) => a.reg === 'tallinn' && clean(a) && a.x.cond === 'N' && a.flip && a.flip.profit > 0 && a.flip.arv / a.x.price <= 2.2).sort((p, q) => q.flip.profit - p.flip.profit), 5);
  const tl = pickN(pool.filter((a) => a.reg === 'tallinn' && clean(a) && a.lt && a.sc && a.sc.perM2).sort((p, q) => q.lt.net - p.lt.net), 10);
  const addr = (x) => `${String(x.address).split(',')[0].trim()}, ${x.district}${x.district !== x.city ? ', ' + x.city : ''}`;
  const hdr = (a) => { const x = a.x; const f = floors(x); return [x.url, addr(x), `   ${x.rooms} tuba, ${nm(x.area)} m², korrus ${f ? f.f + '/' + f.of : 'teadmata (kontrolli)'}, seisukord: ${condLabel(x)}${x.year ? ', ehitusaasta ' + x.year : ''}; küsihind ${eur(x.price)} (${eur(a.perM2)}/m²), ${a.disc === null ? 'müügivõrdluste mediaani ei saa arvutada (võrdlusi ' + a.sc.n + ')' : pc(Math.abs(a.disc), 0) + ' ' + (a.disc >= 0 ? 'alla' : 'üle') + ' võrdluste mediaani ' + eur(a.sc.perM2) + '/m² (' + a.sc.n + ' võrdlust, ' + a.sc.level + ')'}${a.warn.length ? '; märkused: ' + a.warn.join('; ') : ''}`]; };
  const ltLine = (a) => `   Üür ${eur(a.lt.rent)}/kuus (${a.lt.rentN} üürikuulutuse mediaan, ${a.lt.rentLevel}); aastaüür ${eur(a.lt.gross)}, kulud ${eur(a.lt.ku + R.insurance + R.landTax + a.lt.upkeep)}, netotulu ${eur(a.lt.noi)}; investeering ${eur(a.lt.invest)}; netotootlus ${pc(a.lt.net)} (lävend ${pc(R[a.reg].minNet, 0)}: ${a.lt.net >= R[a.reg].minNet ? 'täidetud' : 'ei täida'}); hind, mille juures lävend veel täitub: ${eur(a.lt.maxPrice)}${a.lt.maxPrice > a.x.price ? ' (küsihind on sellest madalam, st lävend täitub varuga)' : ''}.`;
  const L = ['Valik: Jõhvi pikaajaline üür, Tallinna kapitaalremondi flip ja Tallinna pikaajaline üür', ''];
  L.push('Kõik arvutused on küsihinnaga ja kv.ee hinnaga (Kaavee andmeid kasutatakse ainult staatuse kontrolliks). Kuulutuste teksti ei ole käsitsi läbi loetud (osa on kv.ee otsingulehel lühendatud); automaatne tekstiotsing jättis välja kuulutused, kus on märksõnu: KÜ laen/võlg, plaanitud renoveerimine, üürnik, ahiküte, avariiline/niiskus, seadustamata ümberehitus, puudub iseseisev liitumine, pinna vastuolu pealkirjaga; samuti on välja jäetud viimane korrus. Kontrolli enne helistamist kuulutus ise läbi. Pikaajaline üür: netotootlus = (aastaüür 11 kuu eest − KÜ 1,2 €/m²/kuus − kindlustus 100 € − maamaks 60 € (eeldus) − jooksev remont 1% ostuhinnast) / (ostuhind + 1,5% ostukulud + remont 250 €/m² kui kuulutuse järgi vajab remonti); üür on tubade arvu ja pinna (±25%) järgi sarnaste üürikuulutuste mediaan (asum, vajadusel linn või Ida-Virumaa linnad; tase ja arv on rea juures). Flip: müügihind = renoveeritud võrdluste mediaan (asum, vajadusel sarnased asumid) × pind − 5%; kulud: ostukulud 1,5%, kapitaalremont 700 €/m² + 12% reserv, hoidmine 6 kuud (laenuintress 4,5% 70% laenult, KÜ, kommunaalid), müügikulud 3,5%; puhaskasum on enne tulumaksu; objektid, mille müügihind on üle 2,2× küsihinna, on välja jäetud (ebausaldusväärne).', '');
  L.push(`=== JÕHVI: PIKAAJALINE ÜÜR (küsihind kuni 15 000 €; ${jo.length} objekti, järjestus netotootluse järgi; müügisoodsuse nõuet siin ei rakendatud, sest Jõhvis on võrdlusi vähe) ===`, '');
  jo.forEach((a, i) => { const h = hdr(a); L.push(h[0], `${i + 1}. ${h[1]}`, h[2], ltLine(a), ''); });
  const nFlipOK = flips.filter((a) => a.flip.profit >= R.flipMinProfit).length;
  L.push(`=== TALLINN: FLIP KAPITAALREMONDIGA (puhaskasum; ${flips.length} objekti, neist 15 000 € lävendi täidab ${nFlipOK}) ===`, '');
  if (!nFlipOK) L.push('NB: ükski kapitaalremondi flip ei täida praegu 15 000 € lävendit. Allpool on positiivse puhaskasumiga parimad, aga need ei vasta sinu reeglile; kahjumis olevad on välja jäetud.', '');
  else if (nFlipOK < flips.length) L.push('NB: allpool on ka objekte, mis ei täida 15 000 € lävendit; iga rea juures on see märgitud.', '');
  flips.forEach((a, i) => { const h = hdr(a); L.push(h[0], `${i + 1}. ${h[1]}`, h[2], `   Müügihind ${eur(a.flip.arv)} (renoveeritud mediaan ${eur(a.flip.arvM2)}/m², ${a.flip.arvN} võrdlust: ${a.flip.arvLevel}, miinus 5%); kulud: ostukulud ${eur(a.flip.buy)}, kapitaalremont ${eur(a.flip.reno)} + reserv ${eur(a.flip.reserve)}, hoidmine ${eur(a.flip.hold)}, müügikulud ${eur(a.flip.sellC)}; puhaskasum ${eur(a.flip.profit)} (lävend 15 000 €: ${a.flip.profit >= R.flipMinProfit ? 'täidetud' : 'ei täida'}); hind, mille juures 15 000 € kasum veel täitub: ${eur(a.flip.maxPrice)}${a.flip.maxPrice > a.x.price ? ' (küsihind on sellest madalam, st lävend täitub varuga)' : ''}.`, ''); });
  L.push(`=== TALLINN: PIKAAJALINE ÜÜR (netotootlus; ${tl.length} objekti) ===`, '');
  tl.forEach((a, i) => { const h = hdr(a); L.push(h[0], `${i + 1}. ${h[1]}`, h[2], ltLine(a), ''); });
  fs.writeFileSync(path.join(D, 'valik_email.txt'), L.join('\n'));
  console.log(L.join('\n'));
}

// ===================== --ids: valitud kuulutused täisplokina (lävendid ei pea täituma; igal real on märgitud, mis täitub) =====================
function idsMode(list) {
  const out = [];
  for (const id of list) {
    const x = T.clean.find((y) => String(y.id) === String(id));
    if (!x) { console.log(`Pole andmetes: ${id}`); continue; }
    const a = assess(x, true); const k = kaavee(x.id);
    if (!k || !k.status) { console.log(`Välja jäetud: ${x.address}: Kaavee staatust ei leitud`); continue; }
    if (k.status !== 'ACTIVE') { console.log(`Välja jäetud: ${x.address}: Kaavee staatus ${k.status}`); continue; }
    a.kaavee = k; if (a.lt) a.lt = { ...a.lt, ok: true }; if (a.flip) a.flip = { ...a.flip, ok: true }; out.push(a);
  }
  const rank = (a) => { const f = (a.disc !== null && a.disc >= R.minDisc && !a.fails.length) ? 1 : 0; const lt = a.lt ? a.lt.net / R[a.reg].minNet : 0; const fl = a.flip ? a.flip.profit / R.flipMinProfit : 0; return f * 10 + Math.min(1, a.disc === null ? 0 : a.disc / R.minDisc) + Math.min(1.5, Math.max(lt, fl)); };
  out.sort((p, q) => rank(q) - rank(p));
  const L = [];
  out.forEach((a, i) => {
    L.push(...block(a, i + 1));
    const ok = []; const no = [];
    if (a.lt) (a.lt.net >= R[a.reg].minNet ? ok : no).push(`pikaajaline üür ${pc(a.lt.net)} (lävend ${pc(R[a.reg].minNet, 0)})`);
    if (a.flip) (a.flip.profit >= R.flipMinProfit ? ok : no).push(`flip ${eur(a.flip.profit)} (lävend 15 000 €)`);
    L.push(`   Lävendite seis: ${ok.length ? 'täidab ' + ok.join('; ') : 'ükski strateegia ei täida lävendit'}${no.length ? '; ei täida ' + no.join('; ') : ''}; soodsus ${a.disc === null ? 'teadmata' : pc(a.disc, 0)} (nõue 20%).${a.warn.length ? ' Märkused: ' + a.warn.join('; ') + '.' : ''}`, '');
  });
  const full = out.filter((a) => a.disc !== null && a.disc >= R.minDisc && ((a.lt && a.lt.net >= R[a.reg].minNet) || (a.flip && a.flip.profit >= R.flipMinProfit)) && !a.fails.length).length;
  const isFull = (a) => a.disc !== null && a.disc >= R.minDisc && !a.fails.length && ((a.lt && a.lt.net >= R[a.reg].minNet) || (a.flip && a.flip.profit >= R.flipMinProfit)); const nm1 = (a) => a.x.address.split(',')[0]; const subject = process.argv.includes('--near') ? `Napilt filtrist välja jäänud: ${out.map((a) => a.x.address.split(',')[0]).join(', ')}` : `Parimad praegu: ${full} täidab kõik reeglid (${out.filter(isFull).map(nm1).join(', ') || '–'}), ${out.length - full} ei täida ühte või mitut lävendit (${out.filter((a) => !isFull(a)).map(nm1).join(', ')})`;
  const near = process.argv.includes('--near');
  const head = near ? ['Objektid, mis jäid sinu reeglitest napilt alla ja mida sa pole varem kirjas näinud (kv.ee, Kaavee staatus ACTIVE, hinnad kv.ee järgi, arvutused küsihinnaga). Igal real on "Lävendite seis": kirjas on täpselt, milline lävend (soodsus vähemalt 20%, üüritootlus vähemalt 5% või flip vähemalt 15 000 €) ei täitu. Kuulutuste täisteksti ei ole käsitsi läbi loetud, seega KÜ laenu, plaanitud remonti ja üürnikku ei ole kinnitatud: kontrolli kuulutus enne helistamist. Ükski neist ei täida kõiki reegleid. Järjestus on reeglitele lähedasemast alates.', ''] : [`Käsitsi valitud parimad praegused kv.ee kuulutused (Kaavee staatus ACTIVE, hinnad kv.ee järgi, arvutused küsihinnaga). Kuulutuste täisteksti ei ole käsitsi läbi loetud (osa on kv.ee otsingulehel lühendatud), seega KÜ laenu, plaanitud remonti ja üürnikku ei ole kinnitatud: kontrolli kuulutus enne helistamist. Täielikult täidab sinu reeglid (soodsus vähemalt 20%, üüritootlus vähemalt 5% või flip vähemalt 15 000 €, pole viimane korrus) ${full} objekti; ülejäänud ei täida ühte või mitut lävendit (soodsus või üüritootlus on alla nõude) ja see on iga objekti juures eraldi kirjas ("Lävendite seis"); järjestus on kõige reeglitele lähedasemast alates.`, ''];
  fs.writeFileSync(path.join(D, 'ids_email.txt'), `${subject}\n\n${[...head, ...L].join('\n')}`);
  console.log(`ids_email.txt: ${out.length} objekti`);
}

// ===================== --watch: kasutaja püsifiltrid (uued/odavnenud kuulutused) =====================
// Mustamäe 2 tuba 33-50 m2 <=95k; Põhja-Tallinn <=80k (stuudiod kaasa arvatud; >=28 m2 märgitakse "30 m2 klassi", soov ~75k); Tallinn ülejäänud ei kuulu siia.
const WATCH_FILE = path.join(D, 'watch_seen.json');
function watchMatch(x) {
  if (x.city !== 'Tallinn' || x.excl) return null;
  const fl = floors(x); if (fl && fl.f <= 0) return null;
  if (x.district === 'Mustamäe' && x.area >= 19 && x.price <= (x.area < 25 ? 70000 : 80000)) return x.area < 25 ? 'Mustamäe ~20 m² ≤70 000 €' : 'Mustamäe ≤80 000 €';
  if (x.district === 'Põhja-Tallinn' && x.price <= 80000) return x.area >= 28 ? 'Põhja-Tallinn ≥28 m² ≤80 000 € (soov ~75 000 €)' : 'Põhja-Tallinn stuudio/väike ≤80 000 €';
  return null;
}
function watch(markOnly) {
  let seen = {}; try { seen = JSON.parse(fs.readFileSync(WATCH_FILE, 'utf8')); } catch (e) {}
  const hits = T.clean.map((x) => ({ x, why: watchMatch(x) })).filter((h) => h.why);
  const fresh = hits.filter((h) => !(String(h.x.id) in seen) || h.x.price < seen[h.x.id]);
  if (markOnly) { const ids = JSON.parse(fs.readFileSync(path.join(D, 'watch_ids.json'), 'utf8')); ids.forEach(([id, pr]) => { seen[id] = pr; }); fs.writeFileSync(WATCH_FILE, JSON.stringify(seen)); console.log(`watch_seen.json: ${Object.keys(seen).length}`); return; }
  const out = [];
  for (const h of fresh) { const isC24 = String(h.x.id).startsWith('c24-'); const k = isC24 ? null : kaavee(h.x.id); if (k && k.status && k.status !== 'ACTIVE') continue; out.push({ ...h, k, isC24, rh: riskHits(h.x), was: seen[h.x.id] }); }
  out.sort((a, b) => a.why.localeCompare(b.why) || a.x.price - b.x.price);
  if (!out.length) { console.log(`Püsifiltri uusi kuulutusi ei ole (sobivaid kokku ${hits.length}, kõik varem näidatud).`); return; }
  const L = [`Püsifiltrid: ${out.length} uut või odavnenud kuulutust (sobivaid kokku ${hits.length}). Filtrid on ainult hinna, piirkonna ja suuruse järgi, soodsust turu suhtes ega kuulutuse täisteksti ei ole kontrollitud. kv.ee kuulutuste staatus (Kaavee) on iga rea juures; city24 kuulutuste aktiivsust ei saa kontrollida. Seisukorda ei ole kirjas, sest see ei ole filter.`, ''];
  out.forEach((o, i) => { const x = o.x; const fl = floors(x);
    L.push(o.x.url, `${i + 1}. ${String(x.address).split(',')[0].trim()}, ${x.district} [${o.why}]`,
      `   ${eur(x.price)}${o.was ? ` (varem näidatud ${eur(o.was)})` : ''}, ${nm(x.area)} m², ${eur(x.price / x.area)}/m², ${x.rooms} tuba, korrus ${fl ? fl.f + '/' + fl.of + (fl.f === fl.of ? ' (VIIMANE korrus)' : '') : (/Korrus\s+(-?\d+)\b/.exec(x.details || '') ? /Korrus\s+(-?\d+)\b/.exec(x.details)[1] + ' (korruseid kokku ei ole teada, viimast korrust ei saa välistada)' : 'teadmata')}${x.year ? ', ehitusaasta ' + x.year : ''}`,
      `   Staatus: ${o.isC24 ? 'city24, aktiivsust ei saa kontrollida' : (o.k && o.k.status === 'ACTIVE' ? 'kv.ee, Kaavee ACTIVE' : 'kv.ee, Kaavee staatust ei leitud, aktiivsust ei saa kontrollida')}${o.k && o.k.priceInfo && o.k.priceInfo.first && o.k.priceInfo.first !== o.k.priceInfo.last && o.k.priceInfo.last === x.price ? `; hind ${eur(o.k.priceInfo.first)} → ${eur(o.k.priceInfo.last)}` : ''}${o.rh.length ? '; tekstiriskid: ' + o.rh.join(', ') : ''}${(() => { const h = (o.k && o.k.history || []).filter((e) => e.status === 'ACTIVE' && e.price > 0); return h.length > 120 && h.every((e) => e.price === h[0].price) ? `; NB: turul ${h.length} aktiivset päeva ilma ühegi hinnalanguseta, kontrolli enne täisteksti, pinda ja seisukorda` : ''; })()}`, '');
  });
  fs.writeFileSync(path.join(D, 'watch_email.txt'), `Püsifilter: ${out.length} uut/odavnenud (Mustamäe ≤80k, ~20 m² ≤70k; Põhja-Tallinn ≤80k)\n\n${L.join('\n')}`);
  fs.writeFileSync(path.join(D, 'watch_ids.json'), JSON.stringify(out.map((o) => [o.x.id, o.x.price])));
  console.log(`watch_email.txt: ${out.length} kuulutust`);
}

module.exports = { assess, R, floors, riskHits, condLabel, btype, T };
if (require.main !== module) { /* kasutatakse teegina */ }
else if (process.argv.includes('--watch')) watch(false);
else if (process.argv.includes('--watch-mark')) watch(true);
else if (process.argv.includes('--ids')) idsMode((process.argv[process.argv.indexOf('--ids') + 1] || '').split(','));
else if (process.argv.includes('--valik')) valik();
else if (process.argv.includes('--top')) top();
else if (process.argv.includes('--near-daily')) nearDaily(false);
else if (process.argv.includes('--near-mark')) nearDaily(true);
else if (process.argv.includes('--preview')) preview();
else if (process.argv.includes('--daily')) daily();
else if (process.argv.includes('--mark-sent')) markSent();
else console.log('Kasutus: --preview | --daily | --mark-sent | --watch | --watch-mark');
