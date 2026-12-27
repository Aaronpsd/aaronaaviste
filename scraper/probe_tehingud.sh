#!/usr/bin/env bash
# Käivita OMA arvutis: bash scraper/probe_tehingud.sh
set -e
cd "$(dirname "$0")/.."
BR=claude/apartment-scraper-estonian-sites-u3zitn
node scraper/probe_tehingud.js
git add -f data/probe/tehingud.json
git commit -m "Tehinguandmete uuring $(date +%F)" || true
git pull --no-rebase origin "$BR" || true
git push origin "$BR"
echo "Valmis. Ütle Claude'ile, et tehingute uuring on tehtud."
