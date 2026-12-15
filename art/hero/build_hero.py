#!/usr/bin/env python3
"""Cut the keyed hero sprite into 3 cutout layers (body / head / weapon arm), thicken the ink outline, downscale, write
public/art/hero/*.png + hero.json (pivots in texture pixels). Pure Pillow + numpy.
Usage: python3 art/hero/chroma_key.py art/hero/hero-v2-raw.jpg art/hero/hero-v2-keyed.png && python3 art/hero/build_hero.py"""
import json, os, sys
import numpy as np
from PIL import Image
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools'))
from inkcut import defringe, edge_stats

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.environ.get('OUT') or os.path.join(HERE, '..', '..', 'public', 'art', 'hero')
# M2.10: the M2.9 parchment-cream halo (RIM) is gone for good - user rule: no white / light fringe on any cut-out. Contrast on dark
# floors now comes from a soft dark drop shadow drawn by the game under the feet (PlayerView2D), never from a light outline.
os.makedirs(OUT, exist_ok=True)
TEX_H = int(os.environ.get('TEX_H', 120))     # final texture height (px); the game draws it ~2.5x smaller
SS = 2                                         # supersample for the ring so edges antialias
RING = float(os.environ.get('RING', 3.0))      # extra ink outline, in final-texture px
INK = (8, 6, 14)
OVERLAP = 16                                   # source px a moving layer reaches into its neighbour

VARIANT = os.environ.get('HERO', 'v3')       # v3 = simplified icon hero (shipped), v2 = detailed first pass (kept for reference)
src = np.array(Image.open(os.path.join(HERE, f'hero-{VARIANT}-keyed.png')).convert('RGBA')).astype(np.float32)
H, W = src.shape[:2]
a = src[..., 3] / 255.0
ys, xs = np.mgrid[0:H, 0:W]
solid = a > 0.02

# ---- region masks (source coords of the 1024 sprite; found with a grid overlay)
if VARIANT == 'v3':
    # weapon = glove + quill: below the line through the wrist, plus the feather above it, minus the robe
    line_y = 600 + (xs - 645) * (490 - 600) / (760 - 645.0)
    weapon = solid & ((((ys > line_y) & (xs >= 655) & ((ys < 630) | (xs >= 668))) | ((xs >= 742) & (ys < 520))))
    # head = the hood: everything above its lower outline
    cx = [250, 300, 350, 420, 490, 560, 610, 650]; cy = [400, 398, 430, 462, 463, 440, 405, 385]
    head = solid & (ys < np.interp(xs, cx, cy)) & (xs < 650)
    FEET_X, FEET_Y, WRIST, NECK = 450, 905, (700, 570), (450, 440)
else:
    weapon = solid & (((ys >= 458) & (xs >= 652) & (ys < 604)) | ((xs >= 698) & (ys >= 604)) | ((xs >= 735) & (ys < 458)))
    head = solid & (ys < 300) & (xs < 680)
    FEET_X, FEET_Y, WRIST, NECK = 470, 975, (700, 540), (470, 300)

def shift_dilate(m, r):
    """dilate boolean mask by a disc of radius r (px) using shifted ORs"""
    out = m.copy(); R = int(np.ceil(r))
    for dy in range(-R, R + 1):
        for dx in range(-R, R + 1):
            if dx * dx + dy * dy <= r * r and (dx or dy):
                out |= np.roll(np.roll(m, dy, 0), dx, 1)
    return out

body_only = solid & ~weapon
weapon_ext = weapon | (shift_dilate(weapon, OVERLAP) & solid)       # arm layer reaches into the sleeve
head_ext = head | (shift_dilate(head, OVERLAP) & solid)             # head layer reaches into the cloak

def layer(mask, soft=True):
    out = src.copy()
    out[..., 3] = np.where(mask, src[..., 3], 0)
    return out

L = {'body': layer(body_only), 'head': layer(head_ext), 'weapon': layer(weapon_ext)}

# ---- common crop (character bbox + margin for the ring)
bb = np.argwhere(solid)
y0, x0 = bb.min(0); y1, x1 = bb.max(0) + 1
pad = 44
y0 -= pad; x0 -= pad; y1 += pad; x1 += pad
scale = (TEX_H * SS) / (y1 - y0)
w_ss = int(round((x1 - x0) * scale)); h_ss = TEX_H * SS
tw, th = int(round(w_ss / SS)), TEX_H

def resize_premul(img4, size):
    rgb = img4[..., :3] * (img4[..., 3:4] / 255.0)
    chans = [Image.fromarray(np.ascontiguousarray(rgb[..., i]), 'F').resize(size, Image.LANCZOS) for i in range(3)]
    al = Image.fromarray(np.ascontiguousarray(img4[..., 3]), 'F').resize(size, Image.LANCZOS)
    A = np.clip(np.array(al), 0, 255)
    R = np.stack([np.array(c) for c in chans], -1)
    R = np.where(A[..., None] > 0.5, R / np.maximum(A[..., None] / 255.0, 1e-3), 0)
    return np.clip(np.dstack([R, A]), 0, 255)

def crop_scale(img4):
    # the margin may leave the 1024 canvas: pad with transparent pixels first
    P = 80
    padded = np.pad(img4, ((P, P), (P, P), (0, 0)))
    c = padded[y0 + P:y1 + P, x0 + P:x1 + P]
    return resize_premul(np.ascontiguousarray(c), (w_ss, h_ss))

S = {k: crop_scale(v) for k, v in L.items()}
full_a = np.maximum.reduce([S['body'][..., 3], S['head'][..., 3], S['weapon'][..., 3]]) / 255.0   # (hand is a subset of weapon)
# the silhouette the ring must stay outside of: the complete hero at rest
full_bin = full_a > 0.5
ring_r = RING * SS

def ring_for(layer_a):
    m = layer_a > 0.5
    ring = shift_dilate(m, ring_r) & ~full_bin
    return ring

out_info = {}
FIN = {}
for k, img in S.items():
    ring = ring_for(img[..., 3])
    rgb = img[..., :3].copy(); al = img[..., 3].copy()
    # ring pixels: dark ink where the layer has no colour
    free = ring & (al < 255)
    for i in range(3): rgb[..., i] = np.where(free, INK[i] * 1.0, rgb[..., i])
    al = np.where(free, 255.0, al)
    # soften: 2x supersampled -> premultiplied downscale
    big = np.dstack([rgb, al])
    FIN[k] = resize_premul(big.astype(np.float32), (tw, th))

# defringe the OUTER silhouette only (where the composite is not fully opaque); seams between layers stay untouched
comp_a = np.maximum.reduce([FIN[k][..., 3] for k in FIN]) / 255.0
outer = comp_a < 0.999
for k, fin in FIN.items():
    fin = defringe(fin, INK, outer=outer)
    u8 = np.clip(fin, 0, 255).round().astype('uint8')
    Image.fromarray(u8, 'RGBA').save(os.path.join(OUT, f'{k}.png'), optimize=True)
    print(k, edge_stats(u8))
    out_info[k] = True

def to_tex(px, py): return [round((px - x0) * scale / SS, 2), round((py - y0) * scale / SS, 2)]
feet = to_tex(FEET_X, FEET_Y)
info = {
    'texture': [tw, th],
    'feet': feet,                             # ground contact point (bottom of the boots), texture px
    'weaponPivot': to_tex(*WRIST),          # wrist / cuff
    'headPivot': to_tex(*NECK),            # neck
    'bodyPivot': feet,
    'src': f'hero-{VARIANT}-raw.jpg (GenerateImage), chroma-keyed, cut into layers by art/hero/build_hero.py',
}
json.dump(info, open(os.path.join(OUT, 'hero.json'), 'w'), indent=1)
print(info)
# preview sheet: composite at 1x on 3 backgrounds + each layer
comp = Image.new('RGBA', (tw, th), (0, 0, 0, 0))
for k in ('body', 'head', 'weapon'): comp.alpha_composite(Image.open(os.path.join(OUT, f'{k}.png')))
comp.save(os.path.join(HERE, 'preview-composite.png'))

# ---- M2.12: 'hand' = just the fist, drawn procedurally (two lobes + a finger curl, same brown, ink outline) at the weapon pivot.
# It is drawn OVER a prop layer (public/art/hero/prop-<weapon>.png, art/hero/build_props.py) so the held item matches the equipped weapon.
# With the quill equipped the full 'weapon' layer (fist + feather, unchanged) is drawn instead. Same canvas as the other layers.
def draw_hand():
    HS = 4
    gl = (solid & weapon & (src[..., 0] > 70) & (src[..., 0] < 150) & (src[..., 1] > 40) & (src[..., 1] < 110) & (src[..., 2] < 70)
          & (xs > 650) & (xs < 780) & (ys > 500) & (ys < 650))
    brown = np.median(src[gl][:, :3], axis=0) if gl.sum() > 50 else np.array([112, 72, 30.0])
    dark = brown * 0.62
    sc = scale / SS
    def tx(px, py): return ((px - x0) * sc, (py - y0) * sc)
    yy, xx = np.mgrid[0:th * HS, 0:tw * HS] / HS
    def circ(cx, cy, r):
        c = tx(cx, cy); return np.hypot(xx - c[0], yy - c[1]) <= r * sc
    lobeA, lobeB = circ(702, 553, 58), circ(743, 603, 52)
    fist = lobeA | lobeB
    outline = shift_dilate(fist, 2.3 * HS) & ~fist
    rim = fist & ~shift_dilate(~fist, 1.2 * HS)
    # finger curl: an arc along lobe B's upper-left
    cB = tx(743, 603)
    d = np.hypot(xx - cB[0], yy - cB[1]) / (52 * sc)
    ang = np.arctan2(yy - cB[1], xx - cB[0])
    curl = (np.abs(d - 0.78) < 0.07) & (ang > -2.9) & (ang < -0.5)
    out = np.zeros((th * HS, tw * HS, 4)); out[..., :3] = INK
    out[outline, 3] = 255
    out[fist, :3] = brown; out[fist, 3] = 255
    out[fist & curl, :3] = dark
    out[rim & ~curl, :3] = brown * 0.85
    big = out.astype(np.float32)
    fin = resize_premul(big, (tw, th))
    fin = defringe(fin, INK)
    u8 = np.clip(fin, 0, 255).round().astype('uint8')
    Image.fromarray(u8, 'RGBA').save(os.path.join(OUT, 'hand.png'), optimize=True)
    print('hand', edge_stats(u8), 'brown', brown.round())
draw_hand()
