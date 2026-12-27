#!/usr/bin/env bash
# Käivita OMA arvutis: bash scraper/probe_ariregister.sh
set -e
cd "$(dirname "$0")/.."
BR=claude/apartment-scraper-estonian-sites-u3zitn
node scraper/probe_ariregister.js
git add -f data/probe/ariregister.json
git commit -m "Äriregistri uuring $(date +%F)" || true
git pull --no-rebase origin "$BR" || true
git push origin "$BR"
echo "Valmis. Ütle Claude'ile, et Äriregistri uuring on tehtud."
