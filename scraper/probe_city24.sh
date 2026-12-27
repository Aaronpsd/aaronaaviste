#!/usr/bin/env bash
# Käivita OMA arvutis: bash scraper/probe_city24.sh
set -e
cd "$(dirname "$0")/.."
BR=claude/apartment-scraper-estonian-sites-u3zitn
git checkout "$BR"; git pull --ff-only origin "$BR"
[ -d node_modules/playwright ] || { npm init -y >/dev/null; npm i playwright; }
npx playwright install chromium
node scraper/probe_city24_api.js
git add -f data/probe
git commit -m "city24 API uuring $(date +%F)" || true
git push origin "$BR"
echo "Valmis. Ütle Claude'ile, et city24 API uuring on tehtud."
