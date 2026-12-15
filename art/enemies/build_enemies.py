#!/usr/bin/env python3
"""M2.11 enemy / boss sprites: raw GenerateImage masters (art/enemies/raw/<key>.jpg, flat chroma background) ->
public/art/enemies/<key>.png (+ optional per-action pose <key>-<state>.png on the SAME canvas and anchor) + manifest fragment.

Pipeline per sprite (Agent Sprite Forge / create-game-assets style, free tools only):
  key (border flood + colour un-mix, inkcut.key) -> crop with padding -> premultiplied downscale (2x supersampled) ->
  extra ink ring (thick outline that survives the downscale) -> defringe outer edge (inkcut.defringe: no light fringe) ->
  edge_stats check -> previews over dark and light floors.
Every pose of one enemy shares one canvas and one anchor (feet / ground contact, bottom-centre), never per-frame anchors.
Usage: python3 art/enemies/build_enemies.py"""
import json, os, sys
import numpy as np
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'tools'))
from inkcut import key, defringe, edge_stats, INK
ROOT = os.path.join(HERE, '..', '..')
OUT = os.path.join(ROOT, 'public', 'art', 'enemies')
PREV = os.path.join(HERE, 'preview')
os.makedirs(OUT, exist_ok=True); os.makedirs(PREV, exist_ok=True)
SS = 2
RING = 2.2          # extra ink outline, final texture px
TEXK = 2.75         # texture px per world px (the game draws ~2.75x smaller; crisp on hi-dpi)
tuning = json.load(open(os.path.join(ROOT, 'public', 'tuning.json')))

# key: (displayH world px, accent colour = tuning colour, name, poses)
SPEC = {
    'inkblot':  dict(h=34, name='墨漬怪', rim=True),
    'scribe':   dict(h=38, name='抄寫靈', float=True),
    'tome':     dict(h=44, name='厚書魔'),
    'spitter':  dict(h=34, name='噴墨靈', rim=True),
    'charger':  dict(h=32, name='衝撞蟲'),
    'bomber':   dict(h=31, name='爆墨蟲'),
    'turret':   dict(h=40, name='墨砲台'),
    'guardian': dict(h=64, name='守門者', poses=['windup']),
    'boss':     dict(h=82, name='館長', poses=['windup']),
    'ember':    dict(h=38, name='餘燼抄寫員'),
    'worm':     dict(h=34, name='蠹蟲'),
}


def shift_dilate(m, r):
    out = m.copy(); R = int(np.ceil(r))
    for dy in range(-R, R + 1):
        for dx in range(-R, R + 1):
            if dx * dx + dy * dy <= r * r and (dx or dy):
                out |= np.roll(np.roll(m, dy, 0), dx, 1)
    return out


def resize_premul(img4, size):
    rgb = img4[..., :3] * (img4[..., 3:4] / 255.0)
    chans = [Image.fromarray(np.ascontiguousarray(rgb[..., i]).astype(np.float32), 'F').resize(size, Image.BOX) for i in range(3)]
    al = Image.fromarray(np.ascontiguousarray(img4[..., 3]).astype(np.float32), 'F').resize(size, Image.BOX)
    A = np.clip(np.array(al), 0, 255)
    R = np.stack([np.array(c) for c in chans], -1)
    R = np.where(A[..., None] > 0.5, R / np.maximum(A[..., None] / 255.0, 1e-3), 0)
    return np.clip(np.dstack([R, A]), 0, 255)


def largest_components(alpha, keep_frac=0.01):
    """drop specks (noise blobs) not connected to the main body: keep components >= keep_frac of the biggest"""
    from collections import deque
    m = alpha > 0.5
    H, W = m.shape
    lab = np.zeros((H, W), np.int32); sizes = [0]; n = 0
    for y0, x0 in zip(*np.nonzero(m)):
        if lab[y0, x0]: continue
        n += 1; q = deque([(y0, x0)]); lab[y0, x0] = n; c = 0
        while q:
            y, x = q.popleft(); c += 1
            for yy, xx in ((y+1, x), (y-1, x), (y, x+1), (y, x-1)):
                if 0 <= yy < H and 0 <= xx < W and m[yy, xx] and not lab[yy, xx]:
                    lab[yy, xx] = n; q.append((yy, xx))
        sizes.append(c)
    big = max(sizes)
    keep = np.zeros(n + 1, bool)
    for i, s in enumerate(sizes):
        if i and s >= keep_frac * big: keep[i] = True
    km = keep[lab]
    return shift_dilate(km, 3)  # include the soft edge around kept parts


def keyed(path):
    k = key(Image.open(path), holes=True)
    small = Image.fromarray(np.clip(k[..., 3], 0, 255).astype('uint8')).resize((256, 256), Image.NEAREST)
    keepm = largest_components(np.asarray(small) / 255.0)
    keepm = np.asarray(Image.fromarray(keepm.astype('uint8') * 255).resize(k.shape[1::-1], Image.NEAREST)) > 0
    k[..., 3] = np.where(keepm, k[..., 3], 0)
    return k


def bbox(a, thr=0.5):
    ys, xs = np.nonzero(a > thr * 255)
    return ys.min(), ys.max() + 1, xs.min(), xs.max() + 1


def feet_x(a, y1, y0):
    band = a[max(0, int(y1 - 0.15 * (y1 - y0))):y1] > 127   # ground-contact band = lowest 15% of the figure
    xs = np.nonzero(band.any(0))[0]
    return (xs.min() + xs.max()) / 2.0


def build(key_name, spec):
    master = keyed(os.path.join(HERE, 'raw', f'{key_name}.jpg'))
    poses = {'idle': master}
    for p in spec.get('poses', []):
        fp = os.path.join(HERE, 'raw', f'{key_name}-{p}.jpg')
        if os.path.exists(fp): poses[p] = keyed(fp)
    # scale from the master: its bbox height -> displayH * TEXK texture px
    y0, y1, x0, x1 = bbox(master[..., 3])
    tex_h_char = spec['h'] * TEXK
    scale = tex_h_char / (y1 - y0)            # texture px per source px (shared by all poses: same size on screen)
    # every pose: align its feet (bottom-centre) onto the master's feet; canvas = union of all poses + padding
    placed = {}
    for p, img in poses.items():
        py0, py1, px0, px1 = bbox(img[..., 3])
        fx = feet_x(img[..., 3], py1, py0)
        placed[p] = (img, fx, py1, (py0, py1, px0, px1))
    # extents relative to the feet (source px)
    L = max(fx - b[2] for _, fx, fy, b in placed.values()); R = max(b[3] - fx for _, fx, fy, b in placed.values())
    U = max(fy - b[0] for _, fx, fy, b in placed.values()); D = 0
    pad = int(np.ceil((RING + 3) / scale))   # room for the ring + defringe skirt
    L += pad; R += pad; U += pad; D += pad
    tw = int(np.ceil((L + R) * scale)); th = int(np.ceil((U + D) * scale))
    anchor = [round(L * scale, 2), round(U * scale, 2)]
    out = {}
    for p, (img, fx, fy, b) in placed.items():
        # crop source window [fx-L, fx+R] x [fy-U, fy+D] (pad canvas first)
        P = int(max(L, R, U)) + 4
        padded = np.pad(img, ((P, P), (P, P), (0, 0)))
        cx0 = int(round(fx - L)) + P; cy0 = int(round(fy - U)) + P
        win = padded[cy0:cy0 + int(round(U + D)), cx0:cx0 + int(round(L + R))]
        big = resize_premul(win, (tw * SS, th * SS))
        # thick ink ring outside the silhouette (supersampled)
        m = big[..., 3] > 127
        ring = shift_dilate(m, RING * SS) & ~m
        for i in range(3): big[..., i] = np.where(ring & (big[..., 3] < 255), INK[i], big[..., i])
        big[..., 3] = np.where(ring, 255, big[..., 3])
        fin = resize_premul(big, (tw, th))
        fin = defringe(fin, INK)
        if spec.get('rim'):
            # dark sprites on dark floors: a faint rim in the entity's OWN accent colour (user rule: never white / cream)
            acc = tuning['enemyTypes'][key_name]['color']
            acc = np.array([int(acc[i:i + 2], 16) for i in (1, 3, 5)], np.float64)
            m = fin[..., 3] > 127
            rim = shift_dilate(m, 1.3) & ~m
            ra = np.where(rim, 0.75 * 255, 0)
            na = np.maximum(fin[..., 3], ra)
            w = np.where(rim & (fin[..., 3] < ra), 1.0, 0.0)[..., None]
            fin[..., :3] = fin[..., :3] * (1 - w) + acc * w
            fin[..., 3] = na
        u8 = np.clip(fin, 0, 255).round().astype('uint8')
        name = key_name if p == 'idle' else f'{key_name}-{p}'
        Image.fromarray(u8, 'RGBA').save(os.path.join(OUT, f'{name}.png'), optimize=True)
        st = edge_stats(u8)
        out[p] = {'file': f'art/enemies/{name}.png', 'edge': st}
        print(f'{name:16s} {tw}x{th} anchor {anchor} edge {st}')
    return {'texture': [tw, th], 'anchor': [float(v) for v in anchor], 'poses': out}


def preview(results):
    """ASF review step: every sprite over a dark floor, a light floor and a mid tone, at 1x display size and 3x."""
    bgs = [(0x1b, 0x12, 0x2b), (0x3a, 0x2c, 0x50), (0xd8, 0xc8, 0xa0)]
    cell = 100
    sheet = Image.new('RGBA', (cell * len(results), cell * 3), (0, 0, 0, 255))
    for i, (k, r) in enumerate(results.items()):
        im = Image.open(os.path.join(OUT, f'{k}.png'))
        h = SPEC[k]['h'] * 1.0
        s = h / im.height * 1.0
        im2 = im.resize((max(1, int(im.width * s)), max(1, int(im.height * s))), Image.BILINEAR)
        for j, bg in enumerate(bgs):
            tile = Image.new('RGBA', (cell, cell), bg + (255,))
            tile.alpha_composite(im2, ((cell - im2.width) // 2, cell - im2.height - 8))
            sheet.paste(tile, (i * cell, j * cell))
    sheet.save(os.path.join(PREV, 'enemies-1x.png'))


if __name__ == '__main__':
    results = {}
    only = sys.argv[1:]
    for k, spec in SPEC.items():
        if only and k not in only: continue
        if not os.path.exists(os.path.join(HERE, 'raw', f'{k}.jpg')): print('missing', k); continue
        results[k] = build(k, spec)
    # manifest fragment (merged by art/tools/build_manifest.py)
    frag_path = os.path.join(OUT, 'manifest-fragment.json')
    frag = json.load(open(frag_path)) if os.path.exists(frag_path) and only else {'entities': {}}
    for k, r in results.items():
        d = tuning['enemyTypes'][k]; boss = d.get('behavior') == 'guardian'; spec = SPEC[k]
        hit = d['size']
        frag['entities']['enemy:' + k] = {
            'art': k, 'name': spec['name'], 'render': 'sprite', 'texture': r['texture'], 'anchor': r['anchor'],
            'displayH': spec['h'], 'feetDropPx': 2 if not spec.get('float') else -2, 'hitbox': hit,
            'layers': [{'name': 'body', 'file': r['poses']['idle']['file'], 'pivot': r['anchor']}],
            'poses': {p: v['file'] for p, v in r['poses'].items()},
            'accent': d['color'],
            'shadow': {'w': round(max(hit * 1.15, spec['h'] * 0.55)), 'h': round(max(6, hit * 0.32)), 'alpha': 0.4},
            # per-action states (60 Hz ticks). layerMotion = code rig on the shared anchor; pose = swap to an authored pose.
            # tell -> hit gap comes from the sim's telegraph timers (>= 28 ticks; bosses >= 36 = 600 ms)
            'states': {
                'idle':    {'layerMotion': 'float' if spec.get('float') else 'breathe', 'loop': 'cycle', 'ticks': 96},
                'move':    {'layerMotion': 'float' if spec.get('float') else 'waddle', 'loop': 'cycle', 'ticks': 24},
                'windup':  {'layerMotion': 'crouch+shake', 'pose': 'windup' if 'windup' in r['poses'] else None, 'loop': 'hold', 'events': ['tell']},
                'act':     {'layerMotion': 'stretch+lunge', 'pose': 'windup' if 'windup' in r['poses'] else None, 'loop': 'oneshot', 'events': ['hit']},
                'recover': {'layerMotion': 'sag', 'loop': 'hold'},
                'hurt':    {'layerMotion': 'flash+recoil', 'loop': 'oneshot', 'ticks': 8},
                'dead':    {'layerMotion': 'squash-out', 'loop': 'oneshot', 'ticks': 14},
            },
            'billboard': {'file': r['poses']['idle']['file'], 'pivot': r['anchor'], 'worldH': spec['h']},
            'model3d': None,
            'src': f'art/enemies/raw/{k}.jpg (GenerateImage, style ref art/hero v3)',
        }
    json.dump(frag, open(frag_path, 'w'), indent=1, ensure_ascii=False)
    if not only: preview(results)
