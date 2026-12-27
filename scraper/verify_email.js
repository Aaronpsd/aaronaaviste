#!/usr/bin/env node
// Kontrollib e-kirja mustandit enne saatmist. Väljumiskood 0 = OK, 1 = viga (ÄRA SAADA).
//
// Kasutus:
//   node scraper/verify_email.js <mustand.txt>            # igapäevane mega-kiri: võrdleb data/mega_email.txt-ga
//   node scraper/verify_email.js <mustand.txt> --free     # vabavormiline kiri: kontrollib ainult linke ja nende hindu/pindu
//
// Mustandi formaat: 1. rida = teema, tühi rida, ülejäänud = kirja sisu (täpselt see, mis saadetakse).
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const args = process.argv.slice(2);
const draftPath = args.find((a) => !a.startsWith('--'));
const free = args.includes('--free');
if (!draftPath) { console.error('Kasutus: node scraper/verify_email.js <mustand.txt> [--free]'); process.exit(2); }

const errors = [];
const warns = [];
const fail = (m) => errors.push(m);

const draft = fs.readFileSync(draftPath, 'utf8').replace(/\r/g, '');
const draftLines = draft.split('\n');
const subject = draftLines[0];
const body = draftLines.slice(2).join('\n');

// --- andmed
function readJson(f) { try { return JSON.parse(fs.readFileSync(path.join(root, 'data', f), 'utf8')); } catch (e) { return []; } }
const rows = [...readJson('kv_sale.json'), ...readJson('kv_sale_harju.json'), ...readJson('kv_rent.json'), ...readJson('kv_land.json')];
const byId = new Map();
for (const r of rows) if (r && r.id) byId.set(String(r.id), r);
for (const r of [...readJson('city24_sale.json'), ...readJson('city24_rent.json')]) { const m = r && r.url && r.url.match(/\/(\d{6,8})\/?$/); if (m) byId.set(m[1], r); }
const idOf = (u) => { const m = u.match(/(\d{6,8})(?:\.html)?\/?$/); return m ? m[1] : null; };

// --- üldkontrollid
if (!subject.trim()) fail('Teema (1. rida) on tühi.');
if (draftLines[1] !== '') fail('2. rida peab olema tühi (teema ja sisu eraldaja).');
if (/[*#`|]|^\s*[-•]\s*\*\*/m.test(body.replace(/^- /gm, ''))) fail('Sisus on Markdowni märke (*, #, `, |). Saada lihttekstina.');
if (/\b(undefined|NaN|null|\[object)/.test(draft)) fail('Mustandis on undefined/NaN/null.');
if (/\{\{|\}\}|TODO|XXX/.test(draft)) fail('Mustandis on täitmata kohatäide.');
if (/parandus|vabandust|eelmine(?:s)? kiri|eelmises kirjas/i.test(draft)) fail('Mustand on parandus-kiri. Parandus-kirju ei saadeta: paranda enne saatmist ja saada üks õige kiri.');

// --- lingid peavad olema olemas ja kuuluma andmetesse
const urls = [...new Set((draft.match(/https?:\/\/[^\s)]+/g) || []).map((u) => u.replace(/[.,;]+$/, '')))];
for (const u of urls) {
  if (!/^https:\/\/www\.(kv\.ee|city24\.ee)\//.test(u)) { fail(`Võõras link: ${u}`); continue; }
  const id = idOf(u);
  if (!id) { fail(`Lingist ei leia kuulutuse id-d: ${u}`); continue; }
  const r = byId.get(id);
  if (!r) { fail(`Link pole andmetes (id ${id}): ${u}`); continue; }
  if (r.url && r.url.replace(/\.html$/, '') !== u.replace(/\.html$/, '')) fail(`Lingi tekst erineb andmete lingist (id ${id}):\n   mustandis: ${u}\n   andmetes:  ${r.url}`);
}

if (!free) {
  // --- igapäevane kiri: iga mega_email.txt rida peab mustandis olemas olema, sõna-sõnalt
  const srcPath = path.join(root, 'data', 'mega_email.txt');
  if (!fs.existsSync(srcPath)) { fail('data/mega_email.txt puudub: kirja pole vaja saata.'); }
  else {
    const src = fs.readFileSync(srcPath, 'utf8').replace(/\r/g, '').replace(/\n+$/, '').split('\n');
    if (src[0] !== subject) fail(`Teema ei kattu failiga.\n   fail:    ${src[0]}\n   mustand: ${subject}`);
    const draftBody = draftLines.slice(2);
    // allika sisu (ilma teemata) peab olema mustandis järjest ja muutmata
    const srcBody = src.slice(2);
    let pos = 0;
    for (let i = 0; i < srcBody.length; i++) {
      const j = draftBody.indexOf(srcBody[i], pos);
      if (j === -1) { fail(`Rida puudub või on muudetud (allikas rida ${i + 3}):\n   ${srcBody[i]}`); continue; }
      pos = j + 1;
    }
    // lisaread peavad olema ainult lubatud märkused
    const srcSet = new Set(srcBody);
    for (const l of draftBody) {
      if (l === '' || srcSet.has(l)) continue;
      if (/^NB: Soo 56 on oksjonikuulutus/.test(l)) continue;
      fail(`Mustandis on rida, mida failis pole (kopeeri fail sõna-sõnalt):\n   ${l}`);
    }
    // Soo 56 märkus kui kiri sellest räägib
    if (/oksjonile-tuleb-soo-56/.test(draft) && !/oksjonikuulutus/.test(body)) warns.push('Soo 56 on kirjas, aga oksjoni-märkust pole.');
  }
}

// --- iga "Küsitud X €" plokk: hind peab kattuma andmetega (ainult müügikuulutused)
const blocks = body.split(/\n\s*\n/);
for (const b of blocks) {
  const link = (b.match(/^LINK:\s*(\S+)/m) || [])[1];
  const ask = (b.match(/Küsitud\s+([\d\s]+)\s*€/) || [])[1];
  if (!link || !ask) continue;
  const r = byId.get(idOf(link) || '');
  if (!r) continue;
  const asked = Number(ask.replace(/\s/g, ''));
  if (r.price !== asked) fail(`Hind ei kattu andmetega (${link}): kirjas ${asked} €, andmetes ${r.price} €`);
  const range = b.match(/pakkumisvahemik\s+([\d\s]+)\s*€\s*[–-]\s*([\d\s]+)\s*€\s*\(arvutuses\s+([\d\s]+)\s*€\)/);
  if (range) {
    const [lo, hi, mid] = [range[1], range[2], range[3]].map((s) => Number(s.replace(/\s/g, '')));
    if (!(lo < mid && mid < hi && hi <= asked)) fail(`Pakkumisvahemik ei ole loogiline (${link}): ${lo}–${hi}, arvutuses ${mid}, küsitud ${asked}`);
  }
  const maxBid = (b.match(/Maksimaalne pakkumise hind:\s*([\d\s]+)\s*€/) || [])[1];
  if (maxBid && Number(maxBid.replace(/\s/g, '')) > asked) fail(`Maksimaalne pakkumise hind on kõrgem kui küsitud hind (${link})`);
}

// --- tulemus
if (free) {
  console.log('Lingid ja nende andmed (võrdle käsitsi kirjas toodud hinna ja pinnaga):');
  for (const u of urls) { const r = byId.get(idOf(u) || ''); if (r) console.log(`  ${r.id}  ${r.price} €  ${r.area} m²  ${r.rooms} tuba  ${r.address}`); }
}
for (const w of warns) console.log('HOIATUS: ' + w);
if (errors.length) {
  console.log(`\nKONTROLL EBAÕNNESTUS (${errors.length} viga). ÄRA SAADA. Paranda mustand ja kontrolli uuesti.`);
  for (const e of errors) console.log(' - ' + e);
  process.exit(1);
}
console.log(`\nKONTROLL OK: ${urls.length} linki, ${blocks.filter((b) => /^LINK:/m.test(b)).length} diili-plokki.`);
