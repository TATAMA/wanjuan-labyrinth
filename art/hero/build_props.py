#!/usr/bin/env python3
"""M2.12 held-weapon props for the cut-out hero puppet. One GenerateImage sheet (art/hero/props-raw.jpg, 6 upright props on chroma
green) -> connected-component slicing -> public/art/hero/prop-<weapon>.png + public/art/hero/props.json.
Each prop is its own LAYER with a manifest pivot = the grip point (centre of its handle); the view puts that pivot on the hero's
weapon pivot, draws the prop BEHIND the fist layer ('hand'), and swings it with the same weapon-arm rig. The quill keeps the original
glove+feather layer ('weapon'). Same no-fringe pipeline as every other cut-out (key -> premultiplied downscale -> ink ring -> defringe).
Usage: python3 art/hero/build_props.py"""
import json, os, sys
import numpy as np
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'tools')); sys.path.insert(0, os.path.join(HERE, '..', 'enemies'))
from inkcut import key, defringe, edge_stats, INK
from build_enemies import resize_premul, shift_dilate, label_components
OUT = os.path.join(HERE, '..', '..', 'public', 'art', 'hero')
TEXSCALE = 1.5     # prop texture px per hero texture px (props are small on screen; extra resolution keeps them crisp on hi-dpi)
RING = 1.7         # ink outline, prop texture px
# grid order (3 x 2): id, length in HERO texture px (the hero is 120 tex px tall = 42 world px), rest lean in degrees
PROPS = [('tome', 46, 12), ('pen', 56, 14), ('whip', 64, 14), ('scissors', 50, 14), ('staff', 70, 12), ('boomerang', 44, 10)]


def main():
    k = key(Image.open(os.path.join(HERE, 'props-raw.jpg')), holes=True)
    H, W = k.shape[:2]; F = 4
    small = np.asarray(Image.fromarray(np.clip(k[..., 3], 0, 255).astype('uint8')).resize((W // F, H // F), Image.BOX)) > 127
    lab, sizes = label_components(small)
    Hs, Ws = small.shape
    cell = {}
    for i in range(1, len(sizes)):
        ys, xs = np.nonzero(lab == i)
        cell[i] = min(1, int(ys.mean() / Hs * 2)) * 3 + min(2, int(xs.mean() / Ws * 3))
    info = {}
    for ci, (pid, length, rest) in enumerate(PROPS):
        ids = [i for i, c in cell.items() if c == ci]
        big = max(sizes[i] for i in ids)
        kept = np.isin(lab, [i for i in ids if sizes[i] >= 0.03 * big])
        km = np.asarray(Image.fromarray(shift_dilate(kept, 1).astype('uint8') * 255).resize((W, H), Image.NEAREST)) > 0
        img = k.copy(); img[..., 3] = np.where(km, k[..., 3], 0)
        ys, xs = np.nonzero(img[..., 3] > 127)
        y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
        pad = 10
        crop = np.pad(img[y0:y1, x0:x1], ((pad, pad), (pad, pad), (0, 0)))
        # grip: centre of the handle = the bottom rows of the figure
        a = crop[..., 3] > 127
        fy0, fy1 = pad, pad + (y1 - y0)
        band = a[int(fy1 - 0.1 * (fy1 - fy0)):fy1]
        gx = np.nonzero(band.any(0))[0]; gx = (gx.min() + gx.max()) / 2.0
        gy = fy1 - 0.14 * (fy1 - fy0)
        sc = length * TEXSCALE / (y1 - y0)
        tw, th = int(np.ceil(crop.shape[1] * sc)), int(np.ceil(crop.shape[0] * sc))
        # supersampled ring (like every sprite): thick ink outline that survives the downscale
        SS = 2
        bigi = resize_premul(crop, (tw * SS, th * SS))
        m = bigi[..., 3] > 127
        ring = shift_dilate(m, RING * SS) & ~m
        for i in range(3): bigi[..., i] = np.where(ring & (bigi[..., 3] < 255), INK[i], bigi[..., i])
        bigi[..., 3] = np.where(ring, 255, bigi[..., 3])
        fin = defringe(resize_premul(bigi, (tw, th)), INK)
        u8 = np.clip(fin, 0, 255).round().astype('uint8')
        Image.fromarray(u8, 'RGBA').save(os.path.join(OUT, f'prop-{pid}.png'), optimize=True)
        st = edge_stats(u8)
        info[pid] = {'file': f'art/hero/prop-{pid}.png', 'texture': [tw, th], 'pivot': [round(float(gx * sc), 2), round(float(gy * sc), 2)],
                     'texScale': TEXSCALE, 'restDeg': rest, 'lengthHeroTexPx': length}
        print(pid, tw, th, info[pid]['pivot'], st)
    json.dump({'doc': 'held-weapon prop layers: pivot = grip point in prop texture px; drawn at the hero weapon pivot behind the hand layer; texScale = prop texture px per hero texture px',
               'props': info}, open(os.path.join(OUT, 'props.json'), 'w'), indent=1)


if __name__ == '__main__':
    main()
