#!/usr/bin/env node
// Kohalik city24.ee skänn (käivita OMA arvutis, Cloudflare blokib pilve). Kasutab sama avalikku JSON-API-t, mida city24 leht ise kasutab.
// Salvestab kv.ee-ga samas vormingus: data/city24_sale.json ja data/city24_rent.json. Ei kasuta stealth-vahendeid; 403/Cloudflare -> "BLOKK" ja lõpp.
const fs = require('fs'); const path = require('path');
let chromium; try { ({ chromium } = require('playwright')); } catch (e) { /* vajalik ainult skännimisel */ }
const D = path.join(__dirname, '..', 'data');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const slug = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const MAT = { wooden_house: 'puitmaja', stone_house: 'kivimaja', panel_house: 'paneelmaja', brick_house: 'kivimaja', block_house: 'kivimaja' };
function norm(o, kind) {
  const a = o.address || {}; const at = o.attributes || {};
  const street = (a.street && a.street.name) || ''; const hn = a.house_number ? ' ' + a.house_number : '';
  const apt = a.apartment_number ? '-' + a.apartment_number : '';
  const tallinn = /^Tallinn$/i.test(a.parish_name || '');
  const cityName = String(a.city_name || '').replace(/ linnaosa$/i, '').replace(/^Põhja-Tallinna$/, 'Põhja-Tallinn').replace(/^Kesklinna$/, 'Kesklinn').replace(/a$/i, (m) => m);
  const dist = a.location_name || (tallinn ? cityName.replace(/^Põhja-Tallinna$/, 'Põhja-Tallinn').replace(/^Kesklinna$/, 'Kesklinn') : '');
  const parts = [`${street}${hn}${apt}`.trim()];
  if (tallinn) { if (a.location_name) parts.push(a.location_name); parts.push(cityName.replace(/^Põhja-Tallinna$/, 'Põhja-Tallinn').replace(/^Kesklinna$/, 'Kesklinn').replace(/^Lasnamäe$/, 'Lasnamäe')); parts.push('Tallinn'); }
  else { if (a.city_name) parts.push(a.city_name); if (a.parish_name && a.parish_name !== a.city_name) parts.push(a.parish_name); }
  if (a.county_name) parts.push(String(a.county_name).replace(/ maakond$/i, 'maa'));
  const floor = at.FLOOR; const tf = at.TOTAL_FLOORS;
  const own = (at.OWNERSHIP || []).includes('apartment_ownership') ? 'Korteriomand' : '';
  const det = [floor != null ? `Korrus ${floor}${tf ? '/' + tf : ''}` : null, own, ...((at.BUILDING_MATERIAL || []).map((m) => MAT[m] || m)), o.year_built ? `ehitusaasta ${o.year_built}` : null, (at.HEATING_TYPE || []).includes('stove') ? 'ahiküte' : null].filter(Boolean).join(', ');
  const slogan = ((o.slogans || {}).et_EE || {}).slogan || '';
  const price = +o.price; const area = +o.property_size;
  return { src: 'city24', id: 'c24-' + o.id, url: `https://www.city24.ee/real-estate/${kind === 'rent' ? 'apartments-for-rent' : 'apartments-for-sale'}/${slug([a.parish_name, a.city_name, street].filter(Boolean).join(' '))}/${o.friendly_id}`,
    address: parts.join(', '), details: det, title: slogan, note: o.from_owner ? 'otse omanikult' : '', rooms: o.room_count, area, price, eurM2: area ? Math.round(price / area) : null,
    oldPrice: o.old_price ? +o.old_price : null, fromOwner: !!o.from_owner, booked: !!o.booked, published: o.date_published, onLastFloor: at.ON_LAST_FLOOR === true, lat: o.latitude, lon: o.longitude };
}
module.exports = { norm };
if (require.main === module) (async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ locale: 'et-EE' });
  const page = await ctx.newPage();
  await page.goto('https://www.city24.ee/', { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  async function fetchAll(ts) {
    const out = []; const PER = 50;
    for (let p = 1; p <= 400; p++) {
      const u = `https://api.city24.ee/et_EE/search/realties?address%5Bcc%5D=1&tsType=${ts}&unitType=Apartment&itemsPerPage=${PER}&page=${p}&order%5BdatePublished%5D=desc`;
      const r = await ctx.request.get(u, { headers: { accept: 'application/json', origin: 'https://www.city24.ee', referer: 'https://www.city24.ee/' } });
      const t = await r.text();
      if (r.status() >= 400 || /Just a moment|cf-challenge/i.test(t.slice(0, 2000))) { console.log(`BLOKK: HTTP ${r.status()} (${ts}, lk ${p}); ei proovi uuesti.`); return null; }
      let arr; try { arr = JSON.parse(t); } catch (e) { console.log(`VIGA: vastus pole JSON (${ts}, lk ${p})`); return null; }
      if (!Array.isArray(arr) || !arr.length) break;
      out.push(...arr); if (arr.length < PER) break;
      await sleep(1200);
    }
    return out;
  }
  let ok = true;
  for (const [ts, file] of [['sale', 'city24_sale.json'], ['rent', 'city24_rent.json']]) {
    const raw = await fetchAll(ts);
    if (!raw) { ok = false; break; }
    const rows = raw.map((o) => norm(o, ts)).filter((x) => x.price > 0 && x.area > 0 && !x.booked);
    fs.writeFileSync(path.join(D, file), JSON.stringify(rows));
    console.log(`city24 ${ts}: ${raw.length} kuulutust, salvestatud ${rows.length} -> data/${file}`);
  }
  if (ok) fs.writeFileSync(path.join(D, 'city24_state.json'), JSON.stringify({ at: new Date().toISOString() }));
  await b.close(); process.exit(ok ? 0 : 2);
})();
