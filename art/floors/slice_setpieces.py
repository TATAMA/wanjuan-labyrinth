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


def cut(fl):
    im = np.asarray(Image.open(os.path.join(HERE, 'raw', f'floor{fl}-setpieces.jpg')).convert('RGB')).astype(np.float32)
    H, W = im.shape[:2]
    r, g, b = im[..., 0], im[..., 1], im[..., 2]
    fg = ~((g > 120) & (g > r * 1.35) & (g > b * 1.35))          # green screen key
    fg = erode(dilate(fg, 1.5), 1.5); fg = erode(fg, 1.5)
    red = (r > 150) & (r > g * 1.8) & (r > b * 1.8)               # pure red accents -> palette gold
    im[red] = np.array([200, 160, 90], np.float32)
    out = []
    for i, nm in enumerate(NAMES[fl]):
        cy, cx = divmod(i, 3)
        y0, y1, x0, x1 = cy * H // 3, (cy + 1) * H // 3, cx * W // 3, (cx + 1) * W // 3
        m = largest_parts(fg[y0:y1, x0:x1], 0.05)
        ys, xs = np.nonzero(m)
        if not len(ys): continue
        sub = im[y0:y1, x0:x1][ys.min():ys.max() + 1, xs.min():xs.max() + 1]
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
