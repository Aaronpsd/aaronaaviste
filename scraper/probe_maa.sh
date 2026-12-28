#!/usr/bin/env bash
# Käivita OMA arvutis: bash scraper/probe_maa.sh
set -e
cd "$(dirname "$0")/.."
BR=claude/apartment-scraper-estonian-sites-u3zitn
git checkout "$BR"; git pull --no-rebase origin "$BR"
[ -d node_modules/playwright ] || { npm init -y >/dev/null; npm i playwright; }
npx playwright install chromium
node scraper/probe_maa.js
git add -f data/probe
git commit -m "Maa uuring $(date +%F)" || true
git push origin "$BR"
echo "Valmis. Ütle Claude'ile, et maa uuring on tehtud."
