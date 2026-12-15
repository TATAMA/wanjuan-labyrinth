#!/usr/bin/env python3
"""M2.11 review sheets (ASF review step): enemy line-up with names, card sheet, item/trap sheet, and 4x nearest-neighbour edge
zooms of the cut-outs on a dark and a light floor. Usage: python3 art/tools/make_sheets_m211.py OUT_DIR"""
import json, os, sys
from PIL import Image, ImageDraw, ImageFont
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
OUT = sys.argv[1]; os.makedirs(OUT, exist_ok=True)
m = json.load(open(os.path.join(ROOT, 'public', 'art', 'manifest.json')))['entities']
cards = json.load(open(os.path.join(ROOT, 'src', 'data', 'cards.json')))['cards']
items = json.load(open(os.path.join(ROOT, 'src', 'data', 'items.json')))['items']
FONT = ImageFont.truetype(os.path.join(ROOT, 'public', 'fonts', 'wanjuan-ui.ttf'), 16)
DARK, MID, LIGHT = (0x1b, 0x12, 0x2b), (0x2c, 0x22, 0x40), (0xd8, 0xc8, 0xa0)
img = lambda f: Image.open(os.path.join(ROOT, 'public', f)).convert('RGBA')
order = ['inkblot', 'scribe', 'tome', 'spitter', 'charger', 'bomber', 'turret', 'ember', 'worm', 'guardian', 'boss']

def label(d, x, y, t, col=(240, 230, 200)):
    w = d.textlength(t, font=FONT); d.text((x - w / 2, y), t, font=FONT, fill=col)

# enemy line-up: 2x display size, on the dark floor, with name + hitbox box
k = 2.0
cells = []
for t in order:
    e = m['enemy:' + t]
    for p, f in e['poses'].items():
        cells.append((t, p, e, f))
W = sum(max(90, int(e['texture'][0] * e['displayH'] / e['texture'][1] * k) + 20) for _, _, e, _ in cells)
H = int(82 * k) + 70
sheet = Image.new('RGBA', (W, H), DARK + (255,)); d = ImageDraw.Draw(sheet); x = 0
for t, p, e, f in cells:
    s = e['displayH'] / e['texture'][1] * k
    im = img(f); im = im.resize((int(im.width * s), int(im.height * s)), Image.LANCZOS)
    cw = max(90, im.width + 20); gy = H - 50
    sh = e.get('shadow', {'w': 20, 'h': 6, 'alpha': .4})
    d.ellipse([x + cw / 2 - sh['w'] * k / 2, gy - sh['h'] * k / 2, x + cw / 2 + sh['w'] * k / 2, gy + sh['h'] * k / 2], fill=(0, 0, 0, 110))
    hb = e['hitbox'] * k
    d.rectangle([x + cw / 2 - hb / 2, gy - hb, x + cw / 2 + hb / 2, gy], outline=(127, 255, 212, 120))
    ax = e['anchor'][0] * s
    sheet.alpha_composite(im, (int(x + cw / 2 - ax), int(gy - e['anchor'][1] * s)))
    label(d, x + cw / 2, H - 42, e['name'] + ('（蓄力）' if p != 'idle' else ''))
    label(d, x + cw / 2, H - 22, t, (160, 150, 190)); x += cw
sheet.save(os.path.join(OUT, 'm211-enemy-lineup-sheet.png'))

# card sheet: 7 x 3, card-face art on a mini card in its rarity colour
RAR = {'common': (0xd8, 0xd0, 0xc0), 'rare': (0x4a, 0x9c, 0xff), 'legendary': (0xf4, 0xb3, 0x2e)}
cw, ch = 150, 190
sheet = Image.new('RGBA', (cw * 7, ch * 3), DARK + (255,)); d = ImageDraw.Draw(sheet)
for i, c in enumerate(cards):
    x, y = (i % 7) * cw, (i // 7) * ch
    d.rectangle([x + 8, y + 8, x + cw - 8, y + ch - 8], fill=(0x1c, 0x15, 0x28), outline=RAR[c['rarity']], width=3)
    im = img(m['card:' + c['id']]['layers'][0]['file']).resize((100, 100), Image.LANCZOS)
    sheet.alpha_composite(im, (x + 25, y + 22)); label(d, x + cw / 2, y + 132, c['name'], RAR[c['rarity']])
    label(d, x + cw / 2, y + 156, c['id'], (150, 140, 170))
sheet.save(os.path.join(OUT, 'm211-card-sheet.png'))

# item + trap sheet, each on dark and light floor
ents = [('item:' + it['id'], it['name']) for it in items] + [('trap:' + t, n) for t, n in [('blade', '刀頁地刺'), ('blade_up', '刀頁（觸發）'), ('vent', '火墨噴口'), ('plate', '壓力板'), ('launcher', '箭孔'), ('pool', '墨池')]]
cw = 120
sheet = Image.new('RGBA', (cw * len(ents), 2 * 110 + 30), DARK + (255,)); d = ImageDraw.Draw(sheet)
for i, (key, name) in enumerate(ents):
    for j, bg in enumerate([DARK, LIGHT]):
        d.rectangle([i * cw, j * 110, (i + 1) * cw, (j + 1) * 110], fill=bg)
        im = img(m[key]['layers'][0]['file']).resize((80, 80), Image.LANCZOS)
        sheet.alpha_composite(im, (i * cw + 20, j * 110 + 15))
    label(d, i * cw + cw / 2, 224, name)
sheet.save(os.path.join(OUT, 'm211-item-trap-sheet.png'))

# edge zooms: sprite at in-game size, then 4x nearest, over dark and light floors (fringe would show as a light halo)
def zoom(keys, name):
    tiles = []
    for bg in (DARK, LIGHT):
        row = []
        for kk in keys:
            e = m[kk]; f = e.get('poses', {}).get('idle') or e['layers'][0]['file']
            im = img(f); h = e.get('displayH', 30); s = h / im.height
            small = im.resize((max(1, int(im.width * s)), max(1, int(im.height * s))), Image.BILINEAR)
            t = Image.new('RGBA', (small.width + 8, small.height + 8), bg + (255,)); t.alpha_composite(small, (4, 4))
            row.append(t.resize((t.width * 4, t.height * 4), Image.NEAREST))
        tiles.append(row)
    W = max(sum(t.width for t in r) for r in tiles); H = sum(max(t.height for t in r) for r in tiles)
    out = Image.new('RGBA', (W, H), (0, 0, 0, 255)); y = 0
    for r in tiles:
        x = 0
        for t in r: out.paste(t, (x, y)); x += t.width
        y += max(t.height for t in r)
    out.save(os.path.join(OUT, name))
zoom(['enemy:inkblot', 'enemy:scribe', 'enemy:spitter', 'enemy:worm', 'enemy:ember'], 'm211-edge-zoom-enemies-dark-light.png')
zoom(['enemy:guardian', 'enemy:boss'], 'm211-edge-zoom-bosses-dark-light.png')
zoom(['item:hp_small', 'item:cleanse_all', 'trap:blade', 'trap:pool', 'card:moth_cover'], 'm211-edge-zoom-icons-dark-light.png')
print('ok')
