#!/usr/bin/env node
// Kohalik uuring (käivita OMA arvutis): avab city24.ee ja kinnisvara24.ee müügikuulutuste lehe tavalise brauseriga,
// salvestab lehe HTML-i ja JSON-päringute (XHR) vastused, et saaks kirjutada õige parseri.
// Ei kasuta stealth-/vältimisvahendeid: kui Cloudflare näitab kontrolli või blokki, peatub skript ("BLOKK") ja ei proovi uuesti.
// Kasutus: node scraper/probe_portaalid.js  -> data/probe/*.json
const fs = require('fs'); const path = require('path');
const { chromium } = require('playwright');
const OUT = path.join(__dirname, '..', 'data', 'probe');
fs.mkdirSync(OUT, { recursive: true });
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';
const TARGETS = [
  { name: 'city24', url: 'https://www.city24.ee/et/otsing/korterid-muuk/tallinn' },
  { name: 'kinnisvara24', url: 'https://kinnisvara24.ee/' },
];
const BLOCK = /Just a moment|Attention Required|cf-challenge|Verifying you are human|Access denied/i;
(async () => {
  const browser = await chromium.launch();
  for (const t of TARGETS) {
    const ctx = await browser.newContext({ locale: 'et-EE', userAgent: UA });
    const page = await ctx.newPage();
    const xhr = [];
    page.on('response', async (r) => {
      try {
        const ct = r.headers()['content-type'] || '';
        if (/json/.test(ct) && xhr.length < 15) xhr.push({ url: r.url(), status: r.status(), body: (await r.text()).slice(0, 4000) });
      } catch (e) { /* ignoreeri */ }
    });
    let status = null; let html = '';
    try { const resp = await page.goto(t.url, { waitUntil: 'networkidle', timeout: 60000 }); status = resp && resp.status(); await page.waitForTimeout(3000); html = await page.content(); }
    catch (e) { console.log(`${t.name}: VIGA ${e.message}`); }
    const blocked = (status && status >= 400) || BLOCK.test(html.slice(0, 3000));
    console.log(`${t.name}: HTTP ${status}, HTML ${html.length} B, JSON-vastuseid ${xhr.length}${blocked ? ' -> BLOKK (ei proovi uuesti, Cloudflare ei lase läbi)' : ''}`);
    fs.writeFileSync(path.join(OUT, `${t.name}.json`), JSON.stringify({ url: t.url, status, blocked, htmlHead: html.slice(0, 200000), xhr }, null, 1));
    await ctx.close();
    await new Promise((r) => setTimeout(r, 5000));
  }
  await browser.close();
})();
