#!/usr/bin/env node
// Kohalik uuring (OMA arvutis): laeb Äriregistri avaandmed (lihtandmed + majandusaasta aruannete üldandmed + 2025 aruannete elemendid), pakib lahti
// ja salvestab iga faili esimesed read, et saaks kirjutada KÜ laenukontrolli. Tavalised allalaadimised (avalik litsents), ei mingit vältimist.
const fs = require('fs'); const path = require('path'); const { execSync } = require('child_process');
const TMP = path.join(__dirname, '..', 'data', 'ariregister_tmp'); fs.mkdirSync(TMP, { recursive: true });
const OUT = path.join(__dirname, '..', 'data', 'probe'); fs.mkdirSync(OUT, { recursive: true });
const BASE = 'https://avaandmed.ariregister.rik.ee';
const FILES = ['/sites/default/files/avaandmed/ettevotja_rekvisiidid__lihtandmed.csv.zip', '/sites/default/files/1.aruannete_yldandmed_kuni_30112026.zip', '/sites/default/files/4.2025_aruannete_elemendid_kuni_30112026.zip'];
(async () => {
  const res = [];
  for (const f of FILES) {
    const name = path.basename(f); const zip = path.join(TMP, name);
    try {
      const r = await fetch(BASE + f, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; private-research)' } });
      if (!r.ok) { console.log(`${r.status} ${name}`); res.push({ file: name, status: r.status }); continue; }
      fs.writeFileSync(zip, Buffer.from(await r.arrayBuffer()));
      const dir = path.join(TMP, name.replace(/\.zip$/, '')); fs.mkdirSync(dir, { recursive: true });
      execSync(`tar -xf "${zip}" -C "${dir}"`);
      for (const x of fs.readdirSync(dir)) {
        const p = path.join(dir, x); const fd = fs.openSync(p, 'r'); const buf = Buffer.alloc(16000); const n = fs.readSync(fd, buf, 0, 16000, 0); fs.closeSync(fd);
        const head = buf.slice(0, n).toString('utf8').split('\n').slice(0, 40).join('\n');
        console.log(`OK ${name} -> ${x} (${(fs.statSync(p).size / 1e6).toFixed(1)} MB)`);
        res.push({ file: name, extracted: x, mb: fs.statSync(p).size / 1e6, head });
      }
    } catch (e) { console.log(`VIGA ${name}: ${e.message}`); res.push({ file: name, error: e.message }); }
  }
  fs.writeFileSync(path.join(OUT, 'ku_heads.json'), JSON.stringify(res, null, 1));
  fs.rmSync(TMP, { recursive: true, force: true });
})();
