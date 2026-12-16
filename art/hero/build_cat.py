#!/usr/bin/env python3
"""M3(b) paper-cat hero: art/hero/cat-master.jpg (GenerateImage, flat green bg) -> the same 4 cut-out rig layers the game already
animates (body / head / weapon / hand, same canvas, pivots in hero.json, feet anchor), each with ONE clean even-width warm
off-white paper border (art/tools/paperborder.py). Agent Sprite Forge-style: one master -> shared canvas + feet anchor ->
premultiplied downscale -> border -> uniformity stats. The quill is drawn here as folded paper (no generator needed).
Usage: python3 art/hero/build_cat.py   (env TEX_H=120 BORDER=6)"""
import json, os, sys
import numpy as np
from PIL import Image, ImageDraw
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools'))
from paperborder import PAPER, dilate, key_flat_bg, strip_sticker, resize_premul, paper_layer, border_stats

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.environ.get('OUT') or os.path.join(HERE, '..', '..', 'public', 'art', 'hero')
TEX_H = int(os.environ.get('TEX_H', 120))
BORDER = float(os.environ.get('BORDER', 6))      # paper border, final texture px (~2 px on screen at displayH 42)
SS = 4
CREASE = (92, 52, 28)

img = Image.open(os.path.join(HERE, 'cat-master.jpg')).convert('RGB').transpose(Image.FLIP_LEFT_RIGHT)   # face right
rgb = np.array(img)
H, W = rgb.shape[:2]
fg, bg = key_flat_bg(rgb)
core, sticker = strip_sticker(rgb, fg, sticker_w=int(os.environ.get('STICKER_W', 27)))
print('bg', bg.round(), 'sticker', np.round(sticker), 'core px', int(core.sum()))
ys, xs = np.mgrid[0:H, 0:W]

# ---- folded-paper quill (source coords): two-tone feather facets + vermilion tip + thin crease along the shaft
q = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(q)
grip, tip = np.array([742.0, 652.0]), np.array([905.0, 395.0])
ax = (tip - grip) / np.linalg.norm(tip - grip); nx = np.array([-ax[1], ax[0]])
def P(t, s): p = grip + ax * t * np.linalg.norm(tip - grip) + nx * s; return (float(p[0]), float(p[1]))
d.polygon([P(0.12, 0), P(0.35, 34), P(0.78, 26), P(1.0, 0)], fill=(118, 160, 222, 255))      # lit half (indigo paper: reads against the orange cat and the cream border)
d.polygon([P(0.12, 0), P(0.40, -26), P(0.80, -18), P(1.0, 0)], fill=(72, 104, 172, 255))      # shaded half
d.polygon([P(0.80, 22), P(1.0, 0), P(0.82, -15), P(0.92, 0)], fill=(206, 58, 40, 255))         # vermilion tip
d.line([P(0.0, 0), P(0.98, 0)], fill=CREASE + (255,), width=5)                                 # shaft crease
for t in (0.45, 0.6):
    d.line([P(t, 0), P(t + 0.12, 28)], fill=(90, 128, 196, 255), width=3)
    d.line([P(t, 0), P(t + 0.12, -20)], fill=(52, 80, 140, 255), width=3)
qa = np.array(q)
quill = qa[..., 3] > 127

# ---- region masks (mirrored master, 1024 px; read off a 50 px grid overlay)
head = core & (ys < 522) & (xs >= 345)
arm = core & (xs >= 688) & (ys >= 560) & (ys <= 718)            # front (right) arm + paw: swings with the weapon
FEET_X, FEET_Y, WRIST, NECK = 570, 872, (735, 640), (575, 522)

src4 = np.dstack([rgb.astype(np.float32), np.full((H, W), 255.0)])
src4[quill, :3] = qa[quill, :3]

# ---- shared canvas: whole cat + quill, padded for the border; height -> TEX_H
allm = core | quill
bb = np.argwhere(allm); y0, x0 = bb.min(0); y1, x1 = bb.max(0) + 1
pad = int(np.ceil((BORDER + 3) * (y1 - y0) / TEX_H))
y0 -= pad; x0 -= pad; y1 += pad; x1 += pad
scale = TEX_H / (y1 - y0)
tw, th = int(round((x1 - x0) * scale)), TEX_H
ws, hs = tw * SS, th * SS

def to_ss(arr, is_mask):
    P_ = pad + 8
    a = np.pad(arr, ((P_, P_), (P_, P_)) + (((0, 0),) if arr.ndim == 3 else ()))
    c = a[y0 + P_:y1 + P_, x0 + P_:x1 + P_]
    if is_mask:
        return np.array(Image.fromarray((c * 255).astype(np.uint8)).resize((ws, hs), Image.BILINEAR)) > 127
    return np.dstack([np.array(Image.fromarray(np.ascontiguousarray(c[..., i]).astype(np.float32), 'F').resize((ws, hs), Image.LANCZOS)) for i in range(3)])

RGB = np.clip(to_ss(src4[..., :3], False), 0, 255)
M = {'core': to_ss(core, True), 'head': to_ss(head, True), 'arm': to_ss(arm, True), 'quill': to_ss(quill, True)}
full = M['core'] | M['quill']
bw = BORDER * SS
body_core = M['core'] & ~M['arm']
head_core = M['head'] | (dilate(M['head'], 16 * scale * SS) & body_core & ~M['arm'])    # head reaches into the body so seams never open
layers = {
    'body': paper_layer(RGB, body_core, bw, M['core']),
    'head': paper_layer(RGB, head_core, bw, M['core']),
    'weapon': paper_layer(RGB, M['arm'] | M['quill'], bw, full),
    'hand': paper_layer(RGB, M['arm'], bw, M['core']),
}
os.makedirs(OUT, exist_ok=True)
stats = {}
for k, L in layers.items():
    fin = resize_premul(L, (tw, th))
    u8 = np.clip(fin, 0, 255).round().astype('uint8')
    Image.fromarray(u8, 'RGBA').save(os.path.join(OUT, f'{k}.png'), optimize=True)
comp = Image.new('RGBA', (tw, th), (0, 0, 0, 0))
for k in ('body', 'head', 'hand'): comp.alpha_composite(Image.open(os.path.join(OUT, f'{k}.png')))
comp.save(os.path.join(HERE, 'preview-cat.png'))
stats = border_stats(np.array(comp))
print('composite border', stats)

def to_tex(px, py): return [round((px - x0) * scale, 2), round((py - y0) * scale, 2)]
feet = to_tex(FEET_X, FEET_Y)
info = {'texture': [tw, th], 'feet': feet, 'weaponPivot': to_tex(*WRIST), 'headPivot': to_tex(*NECK), 'bodyPivot': feet,
        'paperBorder': {'color': list(PAPER), 'widthPx': BORDER},
        'src': 'cat-master.jpg (GenerateImage), mirrored, keyed, sticker edge stripped, re-bordered by art/hero/build_cat.py'}
json.dump(info, open(os.path.join(OUT, 'hero.json'), 'w'), indent=1)
print(info)
