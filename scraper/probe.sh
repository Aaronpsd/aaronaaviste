#!/usr/bin/env bash
# Käivita OMA arvutis: bash scraper/probe.sh. Uurib city24 ja kinnisvara24 lehti ja lükkab tulemuse gitti.
set -e
cd "$(dirname "$0")/.."
BR=claude/apartment-scraper-estonian-sites-u3zitn
git checkout "$BR"; git pull --ff-only origin "$BR"
[ -d node_modules/playwright ] || { npm init -y >/dev/null; npm i playwright; }
npx playwright install chromium
node scraper/probe_portaalid.js
git add -f data/probe
git commit -m "Portaalide uuring $(date +%F)" || true
git push origin "$BR"
echo "Valmis. Ütle Claude'ile, et uuring on tehtud."
