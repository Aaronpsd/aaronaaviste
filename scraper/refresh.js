// Värskendab kuulutuste andmed (kv.ee). Kordab kv.ee-le tehtavaid päringuid minimaalselt:
//  - inkrementaalne (vaikimisi): igast andmestikust ainult uuemad lehed, liidetakse olemasolevatega (peatub, kui 2 lehte järjest pole uusi id-sid)
//  - täielik: kogu Eesti müük kuni 150 000 €, kõik üürikuulutused, Harjumaa müük kuni 300 000 € (esmaspäeviti, kui andmeid pole või need on >7 päeva vanad,
//    või käsitsi: REFRESH_FULL=1)
// Kui kv.ee blokeerib (Cloudflare), katkestab kohe, EI kirjuta olemasolevaid andmeid üle ja lõpetab väljumiskoodiga 3.
// Kasutus: node scraper/refresh.js
const fs = require('fs');
const path = require('path');
const { scrape, BlockedError } = require('./kv');
const D = path.join(__dirname, '..', 'data');
const STATE = path.join(D, 'refresh_state.json');
const rd = (f) => { try { return JSON.parse(fs.readFileSync(path.join(D, f), 'utf8')); } catch (e) { return []; } };
const state = (() => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch (e) { return {}; } })();
const today = new Date().toISOString().slice(0, 10);
const ageDays = state.lastFull ? (Date.now() - new Date(state.lastFull).getTime()) / 864e5 : 999;
const sets = [
  { file: 'kv_sale.json', opts: { dealType: 1, priceMax: 150000, maxPages: 90 }, inc: 12 },
  { file: 'kv_rent.json', opts: { dealType: 2, maxPages: 80 }, inc: 12 },
  { file: 'kv_sale_harju.json', opts: { dealType: 1, county: 1, priceMax: 300000, maxPages: 130 }, inc: 12 },
];
const existing = Object.fromEntries(sets.map((s) => [s.file, rd(s.file)]));
const missing = sets.some((s) => existing[s.file].length < 200);
const LOCAL = process.env.REFRESH_LOCAL === '1'; // käivitatud kasutaja enda arvutis (scraper/lokaalne.sh)
const localAge = state.localAt ? (Date.now() - new Date(state.localAt).getTime()) / 36e5 : 999; // tunde
if (!LOCAL && localAge < 30) { console.log(`valmis (kohalik skaneering ${state.localAt}, ${localAge.toFixed(1)} h vana; kv.ee-le päringuid ei tehtud)`); process.exit(0); }
const full = process.env.REFRESH_FULL === '1' || missing || ageDays > 7 || new Date().getUTCDay() === 1;
(async () => {
  fs.mkdirSync(D, { recursive: true });
  const sum = [];
  try {
    for (const s of sets) {
      let res;
      if (full) {
        res = await scrape(s.opts);
        if (res.length < 200) throw new Error(`${s.file}: täisskaneering andis vaid ${res.length} kuulutust, andmeid ei kirjutata üle`);
      } else {
        const old = existing[s.file];
        const fresh = await scrape({ ...s.opts, maxPages: s.inc, known: new Set(old.map((x) => String(x.id))) });
        const map = new Map(old.map((x) => [String(x.id), x]));
        fresh.forEach((x) => map.set(String(x.id), x)); // uuemad kuulutused (ja hinnamuutused) kirjutavad vanad üle
        res = [...map.values()];
      }
      fs.writeFileSync(path.join(D, s.file), JSON.stringify(res));
      sum.push(`${s.file.replace('.json', '')} ${res.length}`);
    }
  } catch (e) {
    if (e instanceof BlockedError) { console.log('BLOKK: ' + e.message + '. Andmeid ei muudetud.'); process.exit(3); }
    console.log('VIGA: ' + e.message); process.exit(2);
  }
  const ns = { ...state };
  if (full) ns.lastFull = new Date().toISOString();
  if (LOCAL) ns.localAt = new Date().toISOString();
  fs.writeFileSync(STATE, JSON.stringify(ns));
  console.log(`valmis (${full ? 'täielik' : 'inkrementaalne'}, ${today}): ${sum.join(', ')}`);
})();
