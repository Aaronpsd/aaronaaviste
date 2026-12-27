#!/usr/bin/env node
// Kohalik uuring (OMA arvutis): city24 avalik JSON-API, mida leht ise kasutab (api.city24.ee). Salvestab 2 lehekülge müügikorterite vastust,
// et saaks kirjutada parseri. Ei kasuta stealth-vahendeid; kui vastus on 403/Cloudflare, peatub ("BLOKK") ega proovi uuesti.
const fs = require('fs'); const path = require('path');
const { chromium } = require('playwright');
const OUT = path.join(__dirname, '..', 'data', 'probe'); fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ locale: 'et-EE' });
  const page = await ctx.newPage();
  await page.goto('https://www.city24.ee/', { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  const urls = [
    'https://api.city24.ee/et_EE/search/count?address%5Bcc%5D=1&tsType=sale&unitType=Apartment',
    'https://api.city24.ee/et_EE/search/realties?address%5Bcc%5D=1&tsType=sale&unitType=Apartment&itemsPerPage=20&page=1&order%5BdatePublished%5D=desc',
    'https://api.city24.ee/et_EE/search/realties?address%5Bcc%5D=1&tsType=sale&unitType=Apartment&itemsPerPage=20&page=2&order%5BdatePublished%5D=desc',
  ];
  const res = [];
  for (const u of urls) {
    const r = await ctx.request.get(u, { headers: { accept: 'application/json', origin: 'https://www.city24.ee', referer: 'https://www.city24.ee/' } });
    const t = await r.text();
    const blocked = r.status() >= 400 || /Just a moment|cf-challenge/i.test(t.slice(0, 2000));
    console.log(`${r.status()} ${t.length} B ${blocked ? 'BLOKK (ei proovi uuesti)' : 'OK'} ${u.slice(0, 110)}`);
    res.push({ url: u, status: r.status(), blocked, body: t.slice(0, 120000) });
    if (blocked) break;
  }
  fs.writeFileSync(path.join(OUT, 'city24_api.json'), JSON.stringify(res, null, 1));
  await b.close();
})();
