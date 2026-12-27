#!/usr/bin/env node
// Kohalik uuring (OMA arvutis): Äriregistri avaandmed (ühistute/KÜ aastaaruanded: laenukohustused). Salvestab lehtede alguse ja lingid.
// Tavalised päringud, ei mingit vältimist; 403/Cloudflare -> "BLOKK".
const fs = require('fs'); const path = require('path');
const OUT = path.join(__dirname, '..', 'data', 'probe'); fs.mkdirSync(OUT, { recursive: true });
const URLS = ['https://avaandmed.ariregister.rik.ee/et/avaandmete-allalaadimine', 'https://avaandmed.ariregister.rik.ee/', 'https://avaandmed.ariregister.rik.ee/et/avaandmete-allalaadimine/majandusaasta-aruanded', 'https://ariregister.rik.ee/est'];
(async () => {
  const res = [];
  for (const u of URLS) {
    try {
      const r = await fetch(u, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; private-research)', accept: 'text/html,application/json' }, redirect: 'follow' });
      const t = await r.text(); const blocked = /Just a moment|cf-challenge|Access denied/i.test(t.slice(0, 3000)) || r.status === 403;
      const links = [...new Set([...t.matchAll(/href="([^"#]+)"/g)].map((m) => m[1]))].slice(0, 400);
      console.log(`${r.status} ${t.length} B ${blocked ? 'BLOKK' : 'OK'} ${u}`);
      res.push({ url: u, status: r.status, blocked, main: ((/<main[\s\S]*<\/main>/i.exec(t) || [t])[0]).slice(0, 60000), links });
    } catch (e) { console.log(`VIGA ${u}: ${e.message}`); res.push({ url: u, error: e.message }); }
    await new Promise((r) => setTimeout(r, 1500));
  }
  fs.writeFileSync(path.join(OUT, 'ariregister.json'), JSON.stringify(res, null, 1));
})();
