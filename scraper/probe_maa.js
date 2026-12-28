#!/usr/bin/env node
// Kohalik uuring (OMA arvutis): maa/krundid kv.ee-s ja city24-s. Ainult 2 lehekülge kv.ee-d ja 3 API päringut city24-st. 403/Cloudflare -> "BLOKK", ei proovi uuesti.
const fs = require('fs'); const path = require('path');
const { chromium } = require('playwright');
const OUT = path.join(__dirname, '..', 'data', 'probe'); fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ locale: 'et-EE' }); const page = await ctx.newPage();
  const res = { kv: {}, city24: [] };
  try {
    const r = await page.goto('https://www.kv.ee/', { waitUntil: 'domcontentloaded', timeout: 45000 });
    if (r && r.status() === 403) throw new Error('BLOKK kv.ee');
    res.kv.links = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => ({ t: a.innerText.trim().slice(0, 40), h: a.getAttribute('href') })).filter((x) => /maa|krunt|kinnistu|muuk/i.test(x.h + x.t)).slice(0, 60));
    console.log('kv.ee lingid maa/krunt:', res.kv.links.filter((x) => /maa|krunt/i.test(x.h + x.t)).slice(0, 10).map((x) => x.h).join(' | '));
    const cand = [...new Set(res.kv.links.map((x) => x.h).filter((h) => /(maa|krunt)[a-z-]*-muuk|maa.*muuk|krunt.*muuk/i.test(h)))].slice(0, 3);
    cand.push('/maa-muuk', '/krundid-muuk');
    res.kv.pages = [];
    for (const h of [...new Set(cand)].slice(0, 3)) {
      const u = h.startsWith('http') ? h : 'https://www.kv.ee' + h; await sleep(3000);
      const rr = await page.goto(u, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch((e) => ({ status: () => 0, e }));
      const st = rr.status ? rr.status() : 0; if (st === 403) { console.log('BLOKK kv.ee', u); break; }
      const html = await page.content();
      res.kv.pages.push({ url: u, status: st, arts: await page.evaluate(() => [...new Set([...document.querySelectorAll('article')].map((a) => a.className))].slice(0, 10)), html: html.slice(0, 60000) });
      console.log(st, u, html.length);
    }
  } catch (e) { console.log('kv.ee viga:', e.message); }
  await page.goto('https://www.city24.ee/', { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  for (const ut of ['Land', 'Plot', 'Lot']) {
    const u = `https://api.city24.ee/et_EE/search/realties?address%5Bcc%5D=1&tsType=sale&unitType=${ut}&itemsPerPage=20&page=1&order%5BdatePublished%5D=desc`;
    const r = await ctx.request.get(u, { headers: { accept: 'application/json', origin: 'https://www.city24.ee', referer: 'https://www.city24.ee/' } });
    const t = await r.text(); const blocked = r.status() >= 400 || /Just a moment|cf-challenge/i.test(t.slice(0, 2000));
    console.log(r.status(), ut, t.length, blocked ? 'BLOKK/VIGA' : 'OK');
    res.city24.push({ unitType: ut, status: r.status(), blocked, body: t.slice(0, 120000) });
    if (r.status() === 403) break; await sleep(1500);
  }
  fs.writeFileSync(path.join(OUT, 'maa.json'), JSON.stringify(res, null, 1));
  await b.close();
})();
