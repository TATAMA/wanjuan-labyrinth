#!/usr/bin/env python3
"""M2.11 card faces, consumable items and floor traps: GenerateImage sheets (art/icons/raw/*.jpg, flat magenta background, icons
in a loose grid) -> one cut-out PNG per icon in public/art/{cards,items,traps}/ + manifest fragment.
Slicing never trusts the generated grid: icons are found as connected alpha components and assigned to the grid cell that holds
their centroid (create-game-assets: "re-slice, never trust generated grids"). Same no-fringe pipeline as the sprites.
Usage: python3 art/icons/build_icons.py"""
import json, os, sys
import numpy as np
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'tools'))
sys.path.insert(0, os.path.join(HERE, '..', 'enemies'))
from inkcut import key, defringe, edge_stats, INK, flood_regions
from build_enemies import resize_premul, shift_dilate
ROOT = os.path.join(HERE, '..', '..')
PUB = os.path.join(ROOT, 'public', 'art')
PREV = os.path.join(HERE, 'preview'); os.makedirs(PREV, exist_ok=True)
SS = 2

# sheet -> (cols, rows, [(group, id) per cell, row-major])
SHEETS = {
    'cards-a': (3, 3, [('cards', 'sharp_edge'), ('cards', 'speed_read'), ('cards', 'hard_spine'),
                       ('cards', 'light_paper'), ('cards', 'ink_soak'), ('cards', 'bookworm_luck'),
                       ('cards', 'paper_cut'), ('cards', 'thorn_bookmark'), ('cards', 'ember_footnote')]),
    'cards-b': (3, 3, [('cards', 'ink_trap'), ('cards', 'double_binding'), ('cards', 'dust_jacket'),
                       ('cards', 'piercing_mark'), ('cards', 'pressed_flower'), ('cards', 'chain_cite'),
                       ('cards', 'book_burning'), ('cards', 'myriad_volumes'), ('cards', 'time_bookmark')]),
    'cards-c-items': (3, 3, [('cards', 'ink_sea'), ('cards', 'moth_cover'), ('cards', 'venom_ink'),
                             ('items', 'hp_small'), ('items', 'hp_large'), ('items', 'st_small'),
                             ('items', 'st_large'), ('items', 'cleanse_small'), ('items', 'cleanse_all')]),
    'traps': (3, 2, [('traps', 'blade'), ('traps', 'blade_up'), ('traps', 'vent'),
                     ('traps', 'plate'), ('traps', 'launcher'), ('traps', 'pool')]),
}
SIZE = {'cards': 112, 'items': 72, 'traps': 96}      # texture px (longest side); drawn at 60 / 22-30 / 30 px
RING = {'cards': 2.4, 'items': 2.2, 'traps': 1.8}
# extra sheets that replace one cell (regenerated icons): file -> (group, id)
SINGLES = {'sharp_edge': ('cards', 'sharp_edge'), 'light_paper': ('cards', 'light_paper'), 'ink_sea': ('cards', 'ink_sea'), 'pool': ('traps', 'pool')}


def components(alpha, min_px=400):
    m = alpha > 127
    regs = []
    from collections import deque
    H, W = m.shape; seen = np.zeros_like(m)
    for y0, x0 in zip(*np.nonzero(m)):
        if seen[y0, x0]: continue
        q = deque([(y0, x0)]); seen[y0, x0] = True; ys = []; xs = []
        while q:
            y, x = q.popleft(); ys.append(y); xs.append(x)
            for yy, xx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                if 0 <= yy < H and 0 <= xx < W and m[yy, xx] and not seen[yy, xx]:
                    seen[yy, xx] = True; q.append((yy, xx))
        if len(ys) >= min_px: regs.append((np.array(ys), np.array(xs)))
    return regs


def finish(win, group):
    """window (float RGBA, already isolated) -> square texture with ink ring + defringe"""
    a = win[..., 3]
    ys, xs = np.nonzero(a > 8)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    side = max(y1 - y0, x1 - x0)
    pad = int(side * 0.07) + 4
    S = side + 2 * pad
    canvas = np.zeros((S, S, 4))
    oy = (S - (y1 - y0)) // 2; ox = (S - (x1 - x0)) // 2
    canvas[oy:oy + y1 - y0, ox:ox + x1 - x0] = win[y0:y1, x0:x1]
    T = SIZE[group]
    big = resize_premul(canvas, (T * SS, T * SS))
    m = big[..., 3] > 127
    ring = shift_dilate(m, RING[group] * SS) & ~m
    for i in range(3): big[..., i] = np.where(ring & (big[..., 3] < 255), INK[i], big[..., i])
    big[..., 3] = np.where(ring, 255, big[..., 3])
    fin = defringe(resize_premul(big, (T, T)), INK)
    return np.clip(fin, 0, 255).round().astype('uint8')


def run():
    out = {}
    for sheet, (cols, rows, cells) in SHEETS.items():
        k = key(Image.open(os.path.join(HERE, 'raw', f'{sheet}.jpg')), holes=True)
        H, W = k.shape[:2]
        groups = {}
        for ys, xs in components(k[..., 3]):
            c = min(cols - 1, int(xs.mean() / (W / cols))); r = min(rows - 1, int(ys.mean() / (H / rows)))
            groups.setdefault(r * cols + c, []).append((ys, xs))
        for idx, (group, iid) in enumerate(cells):
            if iid in SINGLES and os.path.exists(os.path.join(HERE, 'raw', f'{iid}.jpg')):
                continue
            parts = groups.get(idx)
            if not parts: print('MISSING', sheet, idx, iid); continue
            mask = np.zeros((H, W), bool)
            for ys, xs in parts: mask[ys, xs] = True
            mask = shift_dilate(mask, 4)  # take the soft edge with it
            win = k.copy(); win[..., 3] = np.where(mask, win[..., 3], 0)
            out[(group, iid)] = finish(win, group)
    for iid, (group, _) in SINGLES.items():
        p = os.path.join(HERE, 'raw', f'{iid}.jpg')
        if os.path.exists(p):
            k = key(Image.open(p), holes=True)
            comps = components(k[..., 3])
            big = max(comps, key=lambda c: len(c[0]))
            mask = np.zeros(k.shape[:2], bool)
            for ys, xs in comps:
                if len(ys) > 0.02 * len(big[0]): mask[ys, xs] = True
            win = k.copy(); win[..., 3] = np.where(shift_dilate(mask, 4), win[..., 3], 0)
            out[(group, iid)] = finish(win, group)
    frag = {'entities': {}}
    bad = 0
    for (group, iid), u8 in out.items():
        d = os.path.join(PUB, group); os.makedirs(d, exist_ok=True)
        Image.fromarray(u8, 'RGBA').save(os.path.join(d, f'{iid}.png'), optimize=True)
        st = edge_stats(u8)
        bad += st['light'] + st['green']
        T = u8.shape[0]
        frag['entities'][f'{group[:-1]}:{iid}'] = {
            'kind': group[:-1], 'art': iid, 'render': 'sprite', 'texture': [T, T], 'anchor': [T / 2, T / 2],
            'layers': [{'name': 'icon', 'file': f'art/{group}/{iid}.png', 'pivot': [T / 2, T / 2]}],
            'billboard': {'file': f'art/{group}/{iid}.png', 'pivot': [T / 2, T / 2] if group != 'traps' else None, 'decal': group == 'traps'},
            'model3d': None, 'src': f'art/icons/raw (GenerateImage sheet, style ref art/hero v3)',
        }
        print(f'{group:6s} {iid:16s} {T}px edge {st}')
    os.makedirs(os.path.join(PUB, 'icons'), exist_ok=True)
    json.dump(frag, open(os.path.join(PUB, 'icons', 'manifest-fragment.json'), 'w'), indent=1, ensure_ascii=False)
    print(len(out), 'icons; light/green border px total', bad)
    # preview sheets per group on dark and light
    for group in ('cards', 'items', 'traps'):
        ims = [(iid, u8) for (g, iid), u8 in out.items() if g == group]
        cell = SIZE[group] + 12
        sheet = Image.new('RGBA', (cell * len(ims), cell * 2), (0, 0, 0, 255))
        for i, (iid, u8) in enumerate(ims):
            for j, bg in enumerate([(0x1b, 0x12, 0x2b), (0xd8, 0xc8, 0xa0)]):
                t = Image.new('RGBA', (cell, cell), bg + (255,)); t.alpha_composite(Image.fromarray(u8, 'RGBA'), (6, 6)); sheet.paste(t, (i * cell, j * cell))
        sheet.save(os.path.join(PREV, f'{group}.png'))


if __name__ == '__main__':
    run()
