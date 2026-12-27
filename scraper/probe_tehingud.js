#!/usr/bin/env node
// Kohalik uuring (OMA arvutis): Maa- ja Ruumiameti kinnisvaratehingute andmed (avalik statistika/avaandmed). Salvestab lehtede alguse ja lingid,
// et saaks kirjutada parseri. Tavalised päringud, ei mingit vältimist; 403/Cloudflare -> "BLOKK" ja lõpp.
const fs = require('fs'); const path = require('path');
const OUT = path.join(__dirname, '..', 'data', 'probe'); fs.mkdirSync(OUT, { recursive: true });
const URLS = ['https://www.maaamet.ee/maakataster-ja-maa-hindamine/kinnisvaratehingud/kinnisvaratehingute-statistika', 'https://www.maaamet.ee/kinnisvara-hinnastatistika-paringu-juhend', 'https://maaruum.ee/maakataster-ja-maa-hindamine/kinnisvaratehingud/kinnisvaratehingute-statistika'];
(async () => {
  const res = [];
  for (const u of URLS) {
    try {
      const r = await fetch(u, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; private-research)', accept: 'text/html,application/json' }, redirect: 'follow' });
      const t = await r.text(); const blocked = r.status >= 400 || /Just a moment|cf-challenge|Access denied/i.test(t.slice(0, 3000));
      const links = [...new Set([...t.matchAll(/href="([^"#]+)"/g)].map((m) => m[1]))].filter((l) => !/riigimaa|ruumiloome/i.test(l)).slice(0, 300);
      console.log(`${r.status} ${t.length} B ${blocked ? 'BLOKK' : 'OK'} ${u}`);
      res.push({ url: u, status: r.status, blocked, head: t.slice(0, 20000), main: ((/<main[\s\S]*<\/main>/i.exec(t) || [''])[0]).slice(0, 80000), links });
    } catch (e) { console.log(`VIGA ${u}: ${e.message}`); res.push({ url: u, error: e.message }); }
    await new Promise((r) => setTimeout(r, 1500));
  }
  fs.writeFileSync(path.join(OUT, 'tehingud.json'), JSON.stringify(res, null, 1));
})();
