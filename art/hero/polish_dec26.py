#!/usr/bin/env python3
"""2026-12-26 hero & enemy art polish (post-process on the shipped PNGs; idempotent only from a clean rebuild).
  1. paper-cat head: neat ink-brown cat whiskers on both cheeks (drawn, supersampled)
  2. held-weapon props: replace the dark ink outline with one clean off-white paper border (canvas padded, pivots shifted)
  3. boss wind-up: the raised book's green glow halo -> warm amber / parchment glow
  4. bookworm (蠹蟲): magenta underside / feet -> warm sepia-ochre paper
  5. enemy death frames: dark muddy fringe -> off-white paper edge, plus a paper border ring where the canvas allows
Usage: python3 art/hero/polish_dec26.py"""
import json, os, glob
import numpy as np
from PIL import Image, ImageDraw
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, '..', '..')
HERO = os.path.join(ROOT, 'public', 'art', 'hero')
ENE = os.path.join(ROOT, 'public', 'art', 'enemies')
PAPER = np.array([241, 233, 214], np.float64)


def dilate(m, r):
    out = m.copy(); R = int(np.ceil(r)); H, W = m.shape; P = np.pad(m, R)
    for dy in range(-R, R + 1):
        for dx in range(-R, R + 1):
            if (dx or dy) and dx * dx + dy * dy <= r * r:
                out |= P[R + dy:R + dy + H, R + dx:R + dx + W]
    return out


def whiskers():
    p = os.path.join(HERO, 'head.png')
    im = Image.open(p).convert('RGBA')
    S = 4
    lay = Image.new('RGBA', (im.width * S, im.height * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(lay)
    col = (58, 38, 24, 255)
    W = 1.7 * S
    # left cheek (viewer's left): three whiskers fanning out from the muzzle toward the cheek edge
    left = [[(45, 54.5), (36, 53.2), (27.5, 52.6)], [(45, 57.5), (35.5, 58.2), (26.5, 59.6)], [(44.5, 60.3), (36, 62.6), (28.5, 65.2)]]
    right = [[(76, 53.5), (85, 51.8), (93.5, 50.8)], [(76.5, 56.8), (86, 57.2), (95, 58.2)], [(76, 60), (84.5, 62.2), (92, 64.6)]]
    for pts in left + right:
        d.line([(x * S, y * S) for x, y in pts], fill=col, width=int(round(W)), joint='curve')
    lay = lay.resize(im.size, Image.LANCZOS)
    # keep whiskers inside the face art (never on the paper border / outside)
    a = np.asarray(im).astype(int)
    face = (a[..., 3] > 200) & ~((np.abs(a[..., :3] - PAPER).max(-1) <= 14))
    L = np.asarray(lay).astype(np.float64).copy()
    L[..., 3] *= face
    out = im.copy(); out.alpha_composite(Image.fromarray(L.round().astype('uint8'), 'RGBA'))
    out.save(p, optimize=True)
    print('whiskers drawn')


def prop_borders(pad=5, width=3.2):
    pj = os.path.join(HERO, 'props.json')
    meta = json.load(open(pj))
    for pid, m in meta['props'].items():
        p = os.path.join(ROOT, 'public', m['file'])
        im = np.asarray(Image.open(p).convert('RGBA')).astype(np.float64)
        im = np.pad(im, ((pad, pad), (pad, pad), (0, 0)))
        a = im[..., 3]
        solid = a > 110
        # strip the old dark ink outline: outer band (~2.2 px) of dark pixels
        inner = solid.copy()
        for _ in range(2):
            inner = inner & ~dilate(~inner, 1.0)
        band = solid & ~dilate(inner, 0.5)
        lum = im[..., :3].mean(-1)
        dark_outline = band & (lum < 70)
        core = solid & ~dark_outline
        # paper ring around the core
        ring_full = dilate(core, width)
        out = np.zeros_like(im)
        out[..., :3] = PAPER
        out[core, :3] = im[core, :3]
        # alpha: core opaque; ring opaque; antialias outer edge via supersampled distance
        S = 4
        H, W = core.shape
        big = np.asarray(Image.fromarray((core * 255).astype('uint8')).resize((W * S, H * S), Image.NEAREST)) > 127
        rb = dilate(big, width * S)
        cov = np.asarray(Image.fromarray((rb * 255).astype('uint8')).resize((W, H), Image.BOX)).astype(np.float64) / 255.0
        cov_core = np.asarray(Image.fromarray((big * 255).astype('uint8')).resize((W, H), Image.BOX)).astype(np.float64) / 255.0
        alpha = np.maximum(cov, cov_core) * 255
        # keep original soft core edges inside
        alpha = np.where(core, 255, alpha)
        out[..., 3] = alpha
        # colour of partial outer pixels = paper (already)
        Image.fromarray(np.clip(out, 0, 255).round().astype('uint8'), 'RGBA').save(p, optimize=True)
        m['texture'] = [int(W), int(H)]
        m['pivot'] = [round(m['pivot'][0] + pad, 2), round(m['pivot'][1] + pad, 2)]
        print(pid, m['texture'], m['pivot'])
    meta['doc'] += '; 2026-12-26: dark ink outline replaced by a clean off-white paper border (canvas padded by 5 px, pivots shifted by 5)'
    json.dump(meta, open(pj, 'w'), indent=1)


def boss_glow():
    p = os.path.join(ENE, 'boss-windup.png')
    im = np.asarray(Image.open(p).convert('RGBA')).astype(np.float64)
    r, g, b = im[..., 0], im[..., 1], im[..., 2]
    reg = np.zeros(r.shape, bool); reg[0:70, 0:110] = True
    m = reg & (im[..., 3] > 0) & (g > r + 8) & (g > b + 20)
    lum = 0.299 * r + 0.587 * g + 0.114 * b
    # warm amber glow: keep luminance, hue -> gold / parchment
    k = np.clip((g - np.maximum(r, b * 0.5)) / 60.0, 0, 1)
    nr = np.clip(lum * 1.18 + 18, 0, 255); ng = np.clip(lum * 0.98 + 6, 0, 255); nb = np.clip(lum * 0.52, 0, 255)
    for i, n in enumerate((nr, ng, nb)):
        im[..., i] = np.where(m, im[..., i] * (1 - k) + n * k, im[..., i])
    Image.fromarray(np.clip(im, 0, 255).round().astype('uint8'), 'RGBA').save(p, optimize=True)
    print('boss glow recoloured', int(m.sum()))


def worm_tint():
    for p in sorted(glob.glob(os.path.join(ENE, 'worm*.png'))):
        im = np.asarray(Image.open(p).convert('RGBA')).astype(np.float64)
        r, g, b = im[..., 0], im[..., 1], im[..., 2]
        m = (im[..., 3] > 0) & (r > g + 25) & (b > g + 4)
        lum = 0.299 * r + 0.587 * g + 0.114 * b
        # sepia-ochre: red stays, green rises above blue
        nr = np.clip(lum * 1.35 + 20, 0, 255); ng = np.clip(lum * 0.95 + 8, 0, 255); nb = np.clip(lum * 0.45, 0, 255)
        for i, n in enumerate((nr, ng, nb)):
            im[..., i] = np.where(m, n, im[..., i])
        Image.fromarray(np.clip(im, 0, 255).round().astype('uint8'), 'RGBA').save(p, optimize=True)
        print(os.path.basename(p), 'pink px', int(m.sum()))


def death_borders(width=3.0):
    for p in sorted(glob.glob(os.path.join(ENE, '*-dead*.png'))):
        im = np.asarray(Image.open(p).convert('RGBA')).astype(np.float64)
        a = im[..., 3] / 255.0
        body = a > 0.35
        if not body.any():
            continue
        S = 3
        H, W = body.shape
        big = np.asarray(Image.fromarray((body * 255).astype('uint8')).resize((W * S, H * S), Image.NEAREST)) > 127
        rb = dilate(big, width * S)
        ring_cov = np.asarray(Image.fromarray(((rb & ~big) * 255).astype('uint8')).resize((W, H), Image.BOX)).astype(np.float64) / 255.0
        out = im.copy()
        add = ring_cov * (1 - a)            # only where the frame is not already opaque
        newa = a + add
        for i in range(3):
            out[..., i] = np.where(newa > 1e-4, (im[..., i] * a + PAPER[i] * add) / np.maximum(newa, 1e-4), 0)
        out[..., 3] = newa * 255
        # outer antialiased fringe that is dark / muddy -> paper colour (keep its alpha so the edge stays soft)
        edge = (out[..., 3] > 4) & (out[..., 3] < 250) & dilate(out[..., 3] <= 4, 2.0)
        lum = out[..., :3].mean(-1)
        muddy = edge & (np.abs(out[..., :3] - PAPER).max(-1) > 26)
        for i in range(3):
            out[..., i] = np.where(muddy, PAPER[i], out[..., i])
        Image.fromarray(np.clip(out, 0, 255).round().astype('uint8'), 'RGBA').save(p, optimize=True)
    print('death frames re-bordered')


if __name__ == '__main__':
    whiskers(); prop_borders(); boss_glow(); worm_tint(); death_borders()
