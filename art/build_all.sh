#!/usr/bin/env bash
# Rebuild every drawn asset from art/*/raw into public/art (needs python3 + Pillow + numpy; raw sheets are committed).
set -euo pipefail
cd "$(dirname "$0")/.."
python3 art/hero/build_cat.py      # M3(b) paper cat (build_hero.py = the M2 ink hero, kept for reference)
python3 art/hero/build_props.py
python3 art/enemies/build_enemies.py
python3 art/enemies/build_death.py
python3 art/icons/build_icons.py
python3 art/tools/build_manifest.py
node scripts/edge-check.mjs
