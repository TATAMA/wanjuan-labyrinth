#!/usr/bin/env python3
"""frame strip: <key> <pose names...> -> one row per background (dark floor, light floor) at 3x. Usage: preview_strip.py out.png key pose..."""
import json, os, sys
from PIL import Image, ImageDraw
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
out, rows = sys.argv[1], []
specs = []
args = sys.argv[2:]
# groups separated by '--': key pose pose ... -- key pose ...
cur = []
for a in args + ['--']:
    if a == '--':
        if cur: specs.append(cur); cur = []
    else: cur.append(a)
frag = json.load(open(os.path.join(ROOT, 'public/art/enemies/manifest-fragment.json')))['entities']
Z = 3
tiles = []
for sp in specs:
    e = frag['enemy:' + sp[0]]; s = e['displayH'] / e['texture'][1] * Z
    row = []
    for p in sp[1:]:
        im = Image.open(os.path.join(ROOT, 'public', e['poses'][p])).convert('RGBA')
        im = im.resize((round(im.width * s), round(im.height * s)), Image.LANCZOS)
        row.append((p, im, e['anchor'][0] * s, e['anchor'][1] * s))
    tiles.append((sp[0], row))
cw = max(im.width for _, r in tiles for _, im, _, _ in r) + 8
ch = max(im.height for _, r in tiles for _, im, _, _ in r) + 22
nc = max(len(r) for _, r in tiles)
sheet = Image.new('RGB', (cw * nc, ch * len(tiles) * 2))
for bi, bg in enumerate([(0x1b, 0x12, 0x2b), (0xd8, 0xc8, 0xa0)]):
    for ri, (k, row) in enumerate(tiles):
        for ci, (p, im, ax, ay) in enumerate(row):
            t = Image.new('RGBA', (cw, ch), bg + (255,))
            t.alpha_composite(im, (int(cw / 2 - ax), int(ch - 8 - ay)))
            ImageDraw.Draw(t).text((4, 2), f'{k}:{p}', fill=(180, 170, 200, 255) if bi == 0 else (60, 40, 20, 255))
            sheet.paste(t.convert('RGB'), (ci * cw, (bi * len(tiles) + ri) * ch))
sheet.save(out); print(sheet.size)
