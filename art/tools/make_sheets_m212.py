"""Compose labelled M2.12 review sheets from the raw crops (scripts/shots-m212.mjs) and the asset PNGs.
usage: python3 art/tools/make_sheets_m212.py [shots_dir]"""
import sys, glob, os
from PIL import Image, ImageDraw, ImageFont
D = sys.argv[1] if len(sys.argv) > 1 else '/workspace/wanjuan-labyrinth-shots-m212'
R = D + '/_raw'; A = 'public/art'; BEF = '/workspace/m212-scratch/before/public/art'
FONT = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 18)
SMALL = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 14)
BG = (14, 11, 20)
def L(p): return Image.open(p).convert('RGBA')
def lab(im, t, f=FONT): ImageDraw.Draw(im).text((8, 4), t, font=f, fill=(235, 225, 200)); return im
def sheet(rows, title, name, cellw=None, gap=10):
    """rows: [(label, [images])]"""
    h = 34; W = 0; hs = []
    for lbl, ims in rows:
        rh = max(i.height for i in ims); hs.append(rh); W = max(W, sum(i.width for i in ims) + gap * (len(ims) + 1) + 200)
    H = 40 + sum(hs) + gap * len(rows) + 10
    out = Image.new('RGB', (W, H), BG); d = ImageDraw.Draw(out); d.text((10, 8), title, font=FONT, fill=(255, 230, 160))
    y = 40
    for (lbl, ims), rh in zip(rows, hs):
        d.text((8, y + rh // 2 - 8), lbl, font=SMALL, fill=(200, 190, 170)); x = 200
        for i in ims: out.paste(i, (x, y), i if i.mode == 'RGBA' else None); x += i.width + gap
        y += rh + gap
    out.save(f'{D}/{name}'); print('wrote', name, out.size)
def on(im, bgc, pad=6):
    c = Image.new('RGBA', (im.width + pad * 2, im.height + pad * 2), bgc + (255,)); c.alpha_composite(im, (pad, pad)); return c
def fit(im, h): return im.resize((round(im.width * h / im.height), h), Image.LANCZOS)
def raw(n): return L(f'{R}/{n}.png')
FLOOR = (22, 18, 28); LIGHT = (214, 205, 188)

# 1 dark-floor contrast before / after
types = ['inkblot', 'spitter', 'ember', 'tome', 'charger']
sheet([('BEFORE (M2.11)', [fit(raw(f'before-dark-{t}'), 200) for t in types]),
       ('AFTER (M2.12)', [fit(raw(f'after-dark-{t}'), 200) for t in types])],
      'Dark-floor contrast, in-game 4x crops: inkblot / spitter / ember / tome / charger (before vs after)', 'm212-darkfloor-contrast-before-after.png')
sheet([('BEFORE lineup', [fit(raw('before-dark-lineup'), 150)]), ('AFTER lineup', [fit(raw('after-dark-lineup'), 150)])],
      'All nine ordinary enemies on the dark floor (in-game)', 'm212-darkfloor-lineup-before-after.png')
# 2 frame strips (asset art over dark + light, then in-game)
def art_strip(key, names):
    ims = [fit(L(f'{A}/enemies/{key}-{n}.png') if n != 'base' else L(f'{A}/enemies/{key}.png'), 150) for n in names]
    return [on(i, FLOOR) for i in ims], [on(i, LIGHT) for i in ims]
for key, names in [('spitter', ['base', 'idle2', 'move1', 'move2', 'windup', 'windup2', 'attack', 'hurt']),
                   ('charger', ['base', 'idle2', 'move1', 'move2', 'windup', 'windup2', 'attack', 'hurt']),
                   ('inkblot', ['base', 'idle2', 'move1', 'move2', 'windup', 'windup2', 'attack', 'hurt'])]:
    names = [n for n in names if n == 'base' or os.path.exists(f'{A}/enemies/{key}-{n}.png')]
    dk, lt = art_strip(key, names)
    rows = [('drawn frames / dark', dk), ('same / light (edge check)', lt)]
    ig = sorted(glob.glob(f'{R}/after-seq-{key}-*.png'))
    if ig: rows.append(('in-game, sampled live', [fit(L(p), 150) for p in ig]))
    sheet(rows, f'{key}: frame strip ({", ".join(names)})', f'm212-frame-strip-{key}.png')
# 3 death strips
for key in ['inkblot', 'tome', 'ember', 'guardian', 'boss']:
    fr = sorted(glob.glob(f'{A}/enemies/{key}-dead*.png'))
    ims = [fit(L(p), 130) for p in fr]
    rows = [('dead frames / dark', [on(i, FLOOR) for i in ims]), ('same / light', [on(i, LIGHT) for i in ims])]
    ig = sorted(glob.glob(f'{R}/after-death-{key}-*.png'))
    if ig: rows.append(('in-game ~25-60 ms apart', [fit(L(p), 130) for p in ig]))
    sheet(rows, f'{key}: death animation ({"page tear" if key in ("guardian","boss") else "ink dissolve"})', f'm212-death-strip-{key}.png')
# 4 cards
def card(root, n): return fit(L(f'{root}/cards/{n}.png'), 340)
sheet([('BEFORE', [on(card(BEF, 'light_paper'), BG), on(card(BEF, 'sharp_edge'), BG)]),
       ('AFTER', [on(card(A, 'light_paper'), BG), on(card(A, 'sharp_edge'), BG)])],
      'light_paper (left) vs sharp_edge (right)', 'm212-cards-light_paper-vs-sharp_edge.png')
sheet([('BEFORE in-game', [fit(raw('before-card-choice'), 420)]), ('AFTER in-game', [fit(raw('after-card-choice'), 420)])],
      'Card choice screen: ink_sea / light_paper / sharp_edge', 'm212-card-choice-ingame.png')
# 5 icons on dark floor
def ic(root, sub, n, h=150): return fit(L(f'{root}/{sub}/{n}.png'), h)
sheet([('BEFORE / dark', [on(ic(BEF, 'cards', 'ink_sea'), FLOOR), on(ic(BEF, 'traps', 'pool'), FLOOR)]),
       ('AFTER / dark', [on(ic(A, 'cards', 'ink_sea'), FLOOR), on(ic(A, 'traps', 'pool'), FLOOR)]),
       ('AFTER / light', [on(ic(A, 'cards', 'ink_sea'), LIGHT), on(ic(A, 'traps', 'pool'), LIGHT)]),
       ('in-game pool', [fit(raw('before-pool-ingame'), 150), fit(raw('after-pool-ingame'), 150)])],
      'ink_sea card icon + pool trap on a dark floor (ingame row: before | after)', 'm212-icons-dark-floor.png')
# 6 hero weapons
ws = ['quill', 'tome', 'pen', 'whip', 'scissors', 'staff', 'boomerang']
sheet([('BEFORE', [fit(raw(f'before-hero-{w}'), 170) for w in ws]), ('AFTER', [fit(raw(f'after-hero-{w}'), 170) for w in ws])],
      'Hero with each weapon: ' + ' / '.join(ws), 'm212-hero-weapons.png')
