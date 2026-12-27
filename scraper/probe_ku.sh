#!/usr/bin/env bash
# Käivita OMA arvutis: bash scraper/probe_ku.sh
set -e
cd "$(dirname "$0")/.."
BR=claude/apartment-scraper-estonian-sites-u3zitn
node scraper/probe_ku.js
git add -f data/probe/ku_heads.json
git commit -m "KÜ andmete uuring $(date +%F)" || true
git pull --no-rebase origin "$BR" || true
git push origin "$BR"
echo "Valmis. Ütle Claude'ile, et KÜ andmete uuring on tehtud."
