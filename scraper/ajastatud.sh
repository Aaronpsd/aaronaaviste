#!/usr/bin/env bash
# Windows Task Scheduleri sisendpunkt: uuendab koodi ja jooksutab kohaliku skänni; logi: ~/lokaalne.log
cd "$HOME/aaronaaviste" || exit 1
{
  echo "=== $(date '+%F %T') ==="
  git pull --no-rebase origin claude/apartment-scraper-estonian-sites-u3zitn || true
  bash scraper/lokaalne.sh
  echo "=== lõpp $(date '+%F %T') ==="
} >> "$HOME/lokaalne.log" 2>&1
