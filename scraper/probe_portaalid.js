#!/usr/bin/env node
// Kohalik uuring (käivita OMA arvutis): avab city24.ee ja kinnisvara24.ee avalehe ning mõne müügikorterite otsingu lehe tavalise brauseriga,
// salvestab lingid, HTML-i ja JSON-päringute (XHR) vastused, et saaks kirjutada õige parseri.
// Ei kasuta stealth-/vältimisvahendeid: kui Cloudflare näitab kontrolli või blokki, peatub skript ("BLOKK") ja ei proovi uuesti.
// Kasutus: node scraper/probe_portaalid.js  -> data/probe/*.json
const fs = require('fs'); const path = require('path');
const { chromium } = require('playwright');
const OUT = path.join(__dirname, '..', 'data', 'probe');
fs.mkdirSync(OUT, { recursive: true });
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';
const TARGETS = [{ name: 'city24', url: 'https://www.city24.ee/' }, { name: 'kinnisvara24', url: 'https://kinnisvara24.ee/' }];
const BLOCK = /Just a moment|Attention Required|cf-challenge|Verifying you are human|Access denied/i;
const NOISE = /cookielaw|onetrust|sentry|google|doubleclick|facebook|hotjar|clarity|gtm|analytics|adform|criteo/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function visit(ctx, url, tag, res) {
  const page = await ctx.newPage();
  const xhr = [];
  page.on('response', async (r) => {
    try {
      const ct = r.headers()['content-type'] || '';
      if (/json/.test(ct) && !NOISE.test(r.url()) && xhr.length < 40) xhr.push({ url: r.url(), status: r.status(), body: (await r.text()).slice(0, 6000) });
    } catch (e) { /* ignoreeri */ }
  });
  let status = null; let html = '';
  try { const resp = await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 }); status = resp && resp.status(); await page.waitForTimeout(3000); html = await page.content(); }
  catch (e) { console.log(`${tag}: VIGA ${e.message}`); }
  const blocked = (status && status >= 400 && status !== 404 && status !== 410) || BLOCK.test(html.slice(0, 3000));
  const links = await page.$$eval('a[href]', (as) => [...new Set(as.map((a) => a.href))]).catch(() => []);
  console.log(`${tag}: ${url} HTTP ${status}, HTML ${html.length} B, JSON ${xhr.length}, linke ${links.length}${blocked ? ' -> BLOKK (ei proovi uuesti)' : ''}`);
  res.push({ url, status, blocked, htmlHead: html.slice(0, 150000), xhr, links });
  await page.close();
  return { links, blocked };
}
(async () => {
  const browser = await chromium.launch();
  for (const t of TARGETS) {
    const ctx = await browser.newContext({ locale: 'et-EE', userAgent: UA });
    const res = [];
    const home = await visit(ctx, t.url, t.name, res);
    if (!home.blocked) {
      const host = new URL(t.url).host.replace(/^www\./, '');
      const cand = home.links.filter((l) => l.includes(host) && /muuk|müük|korter|sale|otsing|search|apartment/i.test(l)).slice(0, 4);
      for (const l of cand) { await sleep(5000); const r = await visit(ctx, l, t.name, res); if (r.blocked) break; }
    }
    fs.writeFileSync(path.join(OUT, `${t.name}.json`), JSON.stringify(res, null, 1));
    await ctx.close();
    await sleep(5000);
  }
  await browser.close();
})();
