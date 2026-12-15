#!/usr/bin/env python3
"""review sheet: every drawn frame of every enemy in one row, over dark and light floors, at 2x (ASF review step). Usage: preview_frames.py out.png [key...]"""
import glob, json, os, sys
from PIL import Image
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
frag = json.load(open(os.path.join(ROOT, 'public/art/enemies/manifest-fragment.json')))['entities']
keys = sys.argv[2:] or [k.split(':')[1] for k in frag]
Z = 2
rows = []
for k in keys:
    e = frag['enemy:' + k]
    row = [Image.open(os.path.join(ROOT, 'public', f)).convert('RGBA') for f in e['poses'].values()]
    rows.append((k, e, row))
cw = max(im.width for _, _, r in rows for im in r) * Z // 2 + 6
ch = max(im.height for _, _, r in rows for im in r) * Z // 2 + 6
nc = max(len(r) for _, _, r in rows)
W = cw * nc; H = ch * len(rows)
out = Image.new('RGBA', (W, H * 2))
for bi, bg in enumerate([(0x1b, 0x12, 0x2b), (0xd8, 0xc8, 0xa0)]):
    for ri, (k, e, row) in enumerate(rows):
        for ci, im in enumerate(row):
            s = e['displayH'] / e['texture'][1] * Z
            im2 = im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.LANCZOS)
            tile = Image.new('RGBA', (cw, ch), bg + (255,))
            ax, ay = e['anchor'][0] * s, e['anchor'][1] * s
            tile.alpha_composite(im2, (int(cw / 2 - ax), int(ch - 4 - ay)))
            out.paste(tile, (ci * cw, bi * H + ri * ch))
out.convert('RGB').save(sys.argv[1])
print(out.size)
