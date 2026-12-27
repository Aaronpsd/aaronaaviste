#!/usr/bin/env bash
# Käivita see OMA arvutis (kodune internet). Skaneerib kv.ee ja lükkab andmed gitti,
# et pilves töötav päevarutiin saaks neid analüüsida. Kasutus: bash scraper/lokaalne.sh
set -e
cd "$(dirname "$0")/.."
BR=claude/apartment-scraper-estonian-sites-u3zitn
git checkout "$BR"
git pull --ff-only origin "$BR"
[ -d node_modules/playwright ] || { npm init -y >/dev/null; npm i playwright; }
npx playwright install chromium
REFRESH_LOCAL=1 node scraper/refresh.js | tee /tmp/refresh_local.log
grep -q '^valmis' /tmp/refresh_local.log
# city24 (avalik JSON-API, sama arvuti); kui blokk/viga, jätame vahele ja kv.ee andmed lähevad ikka gitti
node scraper/city24.js || echo "city24 jäi vahele (BLOKK/VIGA), kv.ee andmed lähevad ikka edasi"
[ -f data/city24_sale.json ] && git add -f data/city24_sale.json data/city24_rent.json data/city24_state.json || true
git add -f data/kv_sale.json data/kv_rent.json data/kv_sale_harju.json data/refresh_state.json
git commit -m "Kohalik kv.ee andmete uuendus $(date +%F)" || true
git push origin "$BR"
echo "Valmis. Pilverutiin kasutab neid andmeid järgmisel hommikul."
