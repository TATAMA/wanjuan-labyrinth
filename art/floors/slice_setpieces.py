"""M3 floor dioramas, step 1 (2026-12-16): slice the generated papercraft set-piece sheets (art/floors/raw/floorN-setpieces.jpg,
3x3 grid on flat green, concept images docs/m3proposal/floorN-*.jpg as reference) into single cut-outs with ONE even paper
border (same PAPER colour / method as hero + enemies). Writes art/floors/preview/ only; wiring them into the manifest and the
room layout (backdrop / wall / set-piece layers, never on walkable cells) is the next step.
Red accents are pulled toward the floor's palette (red is reserved for telegraphs)."""
import os, sys
import numpy as np
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'tools'))
from paperborder import PAPER, dilate, erode, largest_parts

NAMES = {
  1: ['cabinet', 'lamp-books', 'fern', 'open-books', 'book-row', 'card-catalog', 'chair', 'side-table', 'bookcase'],
  2: ['press', 'drying-rack', 'ink-bottles', 'pen-holder', 'drawers', 'ink-crate', 'kraft-roll', 'workbench', 'blue-shelf'],
  3: ['box-shelf', 'file-boxes', 'ladder', 'fern', 'lamp', 'card-cabinet', 'folders', 'shredder', 'ledger-crate'],
  4: ['candelabra', 'lectern', 'lantern', 'arch', 'scroll-basket', 'seal-stamp', 'candles', 'scroll-case', 'banner'],
  5: ['globe', 'spiral-stair', 'curved-bookcase', 'chandelier', 'star-pages', 'chart-desk', 'telescope', 'gilt-books', 'column'],
}
TEX_H = 160          # texture height per piece (2x of an ~80 px tall on-screen set piece)
BW = 6               # paper border, texture px


def components(m):
    """4-connected labelling (numpy + python flood on a downscaled mask is fast enough for 9 pieces)."""
    H, W = m.shape
    lab = np.zeros((H, W), np.int32); n = 0
    for y0 in range(H):
        for x0 in np.nonzero(m[y0] & (lab[y0] == 0))[0]:
            if lab[y0, x0]: continue
            n += 1; st = [(y0, x0)]; lab[y0, x0] = n
            while st:
                y, x = st.pop()
                for yy, xx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                    if 0 <= yy < H and 0 <= xx < W and m[yy, xx] and not lab[yy, xx]:
                        lab[yy, xx] = n; st.append((yy, xx))
    return lab, n


def cut(fl):
    im = np.asarray(Image.open(os.path.join(HERE, 'raw', f'floor{fl}-setpieces.jpg')).convert('RGB')).astype(np.float32)
    H, W = im.shape[:2]
    r, g, b = im[..., 0], im[..., 1], im[..., 2]
    green = (g > 90) & (g > r * 1.25) & (g > b * 1.25)
    fg = ~green
    fg = erode(dilate(fg, 1.5), 1.5); fg = erode(fg, 2.0)
    # green despill: no channel may make a pixel greener than its red / blue neighbours suggest
    cap = np.maximum(r, b) * 1.02 + 6
    im[..., 1] = np.where(g > cap, cap, g)
    red = (r > 150) & (r > g * 1.8) & (r > b * 1.8)               # pure red accents -> palette gold
    im[red] = np.array([200, 160, 90], np.float32)
    if fl == 4:   # wine / maroon -> plum (red is reserved for telegraphs)
        r, g, b = im[..., 0].copy(), im[..., 1].copy(), im[..., 2].copy()
        wine = (r > g * 1.45) & (r > b * 1.25) & (r > 60) & ~((g > 120) & (r > 180))   # not the candle-gold / flame tones
        im[..., 0] = np.where(wine, r * 0.72, r); im[..., 2] = np.where(wine, np.minimum(255, r * 0.78 + b * 0.35), b)
    # connected regions on a 1/4 mask; big regions are pieces (ordered by grid cell of their centroid), small ones join the nearest piece
    q = 4
    # fill interior holes (sage / green-grey paper parts the green key took out): background = only what touches the sheet edge
    bl, bn = components(~fg[::q, ::q])
    edge = set(np.unique(np.concatenate([bl[0], bl[-1], bl[:, 0], bl[:, -1]]))) - {0}
    holes = (bl > 0) & ~np.isin(bl, list(edge))
    fg = fg | np.kron(holes, np.ones((q, q), bool))[:H, :W]
    small = fg[::q, ::q]
    lab, n = components(small)
    areas = np.bincount(lab.ravel())
    big = [i for i in range(1, n + 1) if areas[i] > small.size * 0.004]
    cents = {i: np.argwhere(lab == i).mean(0) for i in big}
    pieces = {}
    for i in big:
        cy, cx = cents[i]; cell = int(cy * 3 / small.shape[0]) * 3 + int(cx * 3 / small.shape[1])
        pieces.setdefault(cell, []).append(i)
    full_lab = np.kron(lab, np.ones((q, q), np.int32))[:H, :W]
    out = []
    for cell, ids in sorted(pieces.items()):
        nm = NAMES[fl][cell] if cell < len(NAMES[fl]) else f'extra{cell}'
        m = np.isin(full_lab, ids) & fg
        m = largest_parts(m, 0.02)
        ys, xs = np.nonzero(m)
        if not len(ys): continue
        sub = im[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
        mm = m[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
        k = TEX_H / mm.shape[0]
        SS = 4
        tw, th = max(8, int(mm.shape[1] * k)), TEX_H
        bw, bh = (tw + 2 * BW + 4) * SS, (th + 2 * BW + 4) * SS
        big = np.zeros((bh, bw, 4), np.float32)
        ox = oy = (BW + 2) * SS
        rgb = np.asarray(Image.fromarray(sub.astype('uint8')).resize((tw * SS, th * SS), Image.BILINEAR)).astype(np.float32)
        mk = np.asarray(Image.fromarray((mm * 255).astype('uint8')).resize((tw * SS, th * SS), Image.NEAREST)) > 127
        art = np.zeros((bh, bw), bool); art[oy:oy + th * SS, ox:ox + tw * SS] = mk
        # art that is almost the border colour (white pages, ivory) is toned down a little so the border stays one even ring
        near = np.abs(rgb - np.array(PAPER, np.float32)).sum(-1) < 60
        rgb = np.where(near[..., None], rgb * 0.86, rgb)
        big[..., :3] = PAPER
        big[oy:oy + th * SS, ox:ox + tw * SS, :3] = np.where(mk[..., None], rgb, PAPER)
        ring = dilate(art, BW * SS)
        big[..., 3] = np.where(ring, 255, 0)
        pm = big.copy(); pm[..., :3] *= pm[..., 3:4] / 255
        sm = np.asarray(Image.fromarray(pm.astype('uint8')).resize((bw // SS, bh // SS), Image.BOX)).astype(np.float32)
        al = sm[..., 3:4]
        rgbo = np.where(al >= 255, sm[..., :3], np.array(PAPER, np.float32))   # partially transparent = outer paper rim
        Image.fromarray(np.dstack([rgbo, al]).astype('uint8')).save(os.path.join(HERE, 'preview', f'floor{fl}-{nm}.png'))
        out.append(nm)
    return out




if __name__ == '__main__':
    for fl in range(1, 6): print(fl, cut(fl))
