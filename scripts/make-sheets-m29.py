#!/usr/bin/env python3
"""Build the M2.9 readability sheets from the 1:1 crops written by `SHOTS_DIR=... node scripts/playtest-m29.mjs`:
  sizes-sheet.png  (old square vs hero at 32/48/64 px display height, each shown 1x real pixels and 3x enlarged)
  states-sheet.png (idle / left / walk / dodge / hurt / burn / poison / slow / stun / debug hitbox)"""
import os, sys
from PIL import Image, ImageDraw, ImageFont
d = sys.argv[1] if len(sys.argv) > 1 else '/workspace/wanjuan-labyrinth-shots-m29'
try: font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 14)
except Exception: font = ImageFont.load_default()

def sheet(items, cols, scale, cell, out, title=None, bg=(20, 16, 30)):
    rows = (len(items) + cols - 1) // cols
    pad = 8; lab = 22; top = 26 if title else 0
    W = cols * (cell[0] * scale + pad) + pad; H = top + rows * (cell[1] * scale + lab + pad) + pad
    S = Image.new('RGB', (W, H), bg); dr = ImageDraw.Draw(S)
    if title: dr.text((pad, 4), title, fill=(230, 220, 180), font=font)
    for i, (name, label) in enumerate(items):
        p = os.path.join(d, name)
        if not os.path.exists(p): continue
        im = Image.open(p).convert('RGB'); im = im.resize((im.width * scale, im.height * scale), Image.NEAREST)
        x = pad + (i % cols) * (cell[0] * scale + pad); y = top + pad + (i // cols) * (cell[1] * scale + lab + pad)
        S.paste(im, (x, y)); dr.text((x + 2, y + im.height + 3), label, fill=(230, 220, 180), font=font)
    S.save(out); print(out, S.size)

sheet([('m29-size-old.png', 'old placeholder (20px square)'), ('m29-size-32.png', 'hero 32 px tall'), ('m29-size-42.png', 'hero 42 px tall (SHIPPED)'), ('m29-size-48.png', 'hero 48 px tall'), ('m29-size-64.png', 'hero 64 px tall')],
      3, 2, (160, 120), os.path.join(d, 'm29-sizes-sheet.png'), 'Hero readability at real pixel size (800x480 canvas), enlarged 3x, among ink-blob / scribe / tome enemies')
sheet([('m29-hero-idle.png', 'idle'), ('m29-hero-left.png', 'facing left (mirror)'), ('m29-hero-walk.png', 'walking'), ('m29-hero-dodge.png', 'dodge (blue, tilted)'),
       ('m29-hero-hurt.png', 'hurt flash'), ('m29-hero-burn.png', 'burn'), ('m29-hero-poison.png', 'poison'), ('m29-hero-slow.png', 'slow'),
       ('m29-hero-stun.png', 'stun'), ('m29-hero-debug-hitbox.png', 'F3: real 20px hitbox')],
      5, 1, (170, 170), os.path.join(d, 'm29-states-sheet.png'), 'Hero states as seen in a 1366x768 browser window (canvas scaled 1.7x)')
