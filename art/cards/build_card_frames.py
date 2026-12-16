"""M3 card art (user 2026-12-16 20:02): origami / papercraft card frames, procedural (Pillow + numpy only).
Every frame is a folded sheet of coloured paper inside ONE even-width warm off-white paper border (same PAPER colour and
rule as the hero and enemies; checked by scripts/paper-border-check.mjs).
  * 一般卡 (normal): a single matte sheet in the category colour, a folded dog-ear top-right, faint fold creases.
  * 指定卡 (designated): a darker, layered sheet with a gold-foil double frame, gold origami corner folds on all four
    corners and a gold-edged header: visibly the 'keep forever' card.
Shapes (game px, textures are 2x): face 204x262 (clear-reward pick), tile 172x74 (指定口袋), slot 30x30 (R/F/V),
row 360x24 (TAB 收藏冊). Output: public/art/cards/frames/<shape>-<kind>-<cat>.png + manifest fragment entity ui:cardframes."""
import json, os
import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
OUT = os.path.join(ROOT, 'public', 'art', 'cards', 'frames')
PAPER = (241, 233, 214)
K = 2            # texture px per game px
B = 6            # paper border, texture px (3 game px on screen)
SS = 4           # supersampling
CAT = {'spell': (70, 96, 170), 'weapon': (176, 66, 56), 'item': (78, 128, 76), 'buff': (196, 140, 58), 'event': (116, 80, 150)}
GOLD, GOLD_HI, GOLD_LO = (214, 176, 92), (244, 218, 150), (150, 112, 48)
SHAPES = {'face': (204, 262, 10), 'tile': (172, 74, 7), 'slot': (30, 30, 4), 'row': (360, 24, 4)}


def mix(a, b, t): return tuple(int(round(a[i] * (1 - t) + b[i] * t)) for i in range(3))


def frame(shape, kind, cat):
    w, h, rad = SHAPES[shape]
    W, H = (w * K + 2 * B) * SS, (h * K + 2 * B) * SS
    b, r = B * SS, rad * K * SS
    im = Image.new('RGBA', (W, H), PAPER + (0,))
    d = ImageDraw.Draw(im)
    # ONE even paper border: outer rounded rect (radius r+b) in PAPER, body (radius r) inset by exactly b on every side
    d.rounded_rectangle([0, 0, W - 1, H - 1], radius=r + b, fill=PAPER + (255,))
    c = CAT[cat]
    des = kind == 'designated'
    body = mix(c, (18, 12, 24), 0.68 if des else 0.55)
    x0, y0, x1, y1 = b, b, W - 1 - b, H - 1 - b
    d.rounded_rectangle([x0, y0, x1, y1], radius=r, fill=body + (255,))
    bw, bh = x1 - x0, y1 - y0
    small = shape in ('slot', 'row')
    # origami facets: the sheet is folded on its diagonal, so the upper-left half is a touch lighter (paper catching light)
    face = Image.new('RGBA', im.size, (0, 0, 0, 0)); fd = ImageDraw.Draw(face)
    fd.polygon([(x0, y0), (x1, y0), (x0, y1)], fill=mix(body, (255, 255, 255), 0.06) + (255,))
    if not small:
        fd.polygon([(x0, y0 + bh * 0.5), (x0 + bw * 0.5, y1), (x0, y1)], fill=mix(body, (0, 0, 0), 0.10) + (255,))
    mask = Image.new('L', im.size, 0); ImageDraw.Draw(mask).rounded_rectangle([x0, y0, x1, y1], radius=r, fill=255)
    im.paste(face, (0, 0), Image.fromarray(np.minimum(np.asarray(face)[..., 3], np.asarray(mask))))
    d = ImageDraw.Draw(im)
    lw = max(1, SS * K // 2)
    # fold creases (faint)
    if not small:
        cr = mix(body, (255, 255, 255), 0.16) + (255,)
        d.line([(x0 + r, y1 - r), (x1 - r, y0 + r)], fill=cr, width=lw)
        d.line([(x0 + r, y0 + bh * 0.5), (x1 - r, y0 + bh * 0.5)], fill=mix(body, (0, 0, 0), 0.2) + (255,), width=lw)
    # header band in the full category colour (the category reads at a glance)
    hh = {'face': 28, 'tile': 22, 'slot': 0, 'row': 0}[shape] * K * SS
    if hh:
        d.rounded_rectangle([x0, y0, x1, y0 + hh], radius=r, fill=mix(c, (18, 12, 24), 0.2 if des else 0.05) + (255,))
        d.rectangle([x0, y0 + hh - r, x1, y0 + hh], fill=mix(c, (18, 12, 24), 0.2 if des else 0.05) + (255,))
        # pleated header: alternating light / dark folds like a paper fan
        n = max(4, int(bw / (26 * K * SS)))
        for i in range(n):
            if i % 2: d.rectangle([x0 + bw * i / n, y0 + (r if i == 0 or i == n - 1 else 0), x0 + bw * (i + 1) / n, y0 + hh], fill=mix(c, (0, 0, 0), 0.28 if des else 0.12) + (255,))
        d.line([(x0, y0 + hh), (x1, y0 + hh)], fill=(GOLD if des else mix(c, (255, 255, 255), 0.45)) + (255,), width=lw * (3 if des else 2))
    elif shape == 'row' or shape == 'slot':
        # thin category strip on the left edge
        sw = (5 if shape == 'row' else 4) * K * SS
        d.rounded_rectangle([x0, y0, x0 + sw, y1], radius=r, fill=c + (255,))
        d.rectangle([x0 + sw - r, y0, x0 + sw, y1], fill=c + (255,))
    if des:
        # gold foil double frame + gold origami corner folds
        g = (3 if not small else 2) * K * SS
        d.rounded_rectangle([x0 + g, y0 + g, x1 - g, y1 - g], radius=max(1, r - g), outline=GOLD + (255,), width=lw * 2)
        if not small:
            g2 = g + 4 * K * SS
            d.rounded_rectangle([x0 + g2, y0 + g2, x1 - g2, y1 - g2], radius=max(1, r - g2), outline=GOLD_LO + (255,), width=lw)
        s = {'face': 26, 'tile': 16, 'slot': 9, 'row': 9}[shape] * K * SS
        for (cx, cy, sx, sy) in [(x0, y0, 1, 1), (x1, y0, -1, 1), (x0, y1, 1, -1), (x1, y1, -1, -1)]:
            if shape == 'row' and sx == 1: continue      # the left edge carries the category strip
            p0, p1, p2 = (cx + sx * g, cy + sy * g), (cx + sx * (g + s), cy + sy * g), (cx + sx * g, cy + sy * (g + s))
            d.polygon([p0, p1, p2], fill=GOLD + (255,))
            d.polygon([p0, ((p0[0] + p1[0]) / 2, (p0[1] + p2[1]) / 2 + 0), p2], fill=GOLD_HI + (255,))
            d.line([p1, p2], fill=GOLD_LO + (255,), width=lw)
    else:
        # 一般卡: dog-ear folded down at the top-right corner (the flap shows the paper's lighter back)
        s = {'face': 30, 'tile': 18, 'slot': 9, 'row': 10}[shape] * K * SS
        q = r // 2
        d.polygon([(x1 - s, y0), (x1, y0 + s), (x1 - s, y0 + s)], fill=mix(c, (255, 255, 255), 0.35) + (255,))
        d.polygon([(x1 - s, y0 + s), (x1, y0 + s), (x1 - s + s * 0.15, y0 + s + s * 0.18)], fill=mix(body, (0, 0, 0), 0.35) + (255,))
        d.line([(x1 - s, y0), (x1 - s, y0 + s), (x1, y0 + s)], fill=mix(c, (0, 0, 0), 0.3) + (255,), width=lw)
        # the folded-away corner is the paper border's colour (the flap was folded down from there)
        if shape != 'slot':   # on the tiny slot the folded-away corner would make the border visibly uneven
            d.polygon([(x1 - s + lw, y0), (x1 + 1, y0), (x1 + 1, y0 + s - lw)], fill=PAPER + (255,))
    # premultiplied BOX downscale (no ringing, the antialiased rim keeps the flat PAPER colour)
    a = np.asarray(im).astype(np.float32)
    pm = a.copy(); pm[..., :3] *= a[..., 3:4] / 255
    small_im = Image.fromarray(np.clip(pm, 0, 255).astype('uint8')).resize((W // SS, H // SS), Image.BOX)
    o = np.asarray(small_im).astype(np.float32)
    al = o[..., 3:4]
    # the card interior is fully opaque, so every partially transparent pixel is on the outer paper rim: give it the exact PAPER colour
    # (un-premultiplying low-alpha pixels would add rounding error and fail the paper-border check)
    rgb = np.where(al >= 255, o[..., :3], np.array(PAPER, np.float32))
    return Image.fromarray(np.dstack([np.clip(rgb, 0, 255), al]).astype('uint8'))


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    poses = {}
    for shape in SHAPES:
        for kind in ('normal', 'designated'):
            for cat in CAT:
                fn = f'{shape}-{kind}-{cat}.png'
                frame(shape, kind, cat).save(os.path.join(OUT, fn))
                poses[f'{shape}-{kind}-{cat}'] = f'art/cards/frames/{fn}'
    w0 = SHAPES['face']
    frag = {'entities': {'ui:cardframes': {
        'kind': 'ui', 'render': 'sprite', 'art': 'cardframes', 'poses': poses,
        'texture': [w0[0] * K + 2 * B, w0[1] * K + 2 * B], 'texScale': K, 'borderGamePx': B / K,
        'paperBorder': {'color': list(PAPER), 'widthPx': float(B)},
        'src': 'art/cards/build_card_frames.py (procedural origami card frames, M3 card-art pass)'}}}
    json.dump(frag, open(os.path.join(os.path.dirname(OUT), 'manifest-fragment.json'), 'w'), ensure_ascii=False, indent=1)
    print(len(poses), 'frames')
