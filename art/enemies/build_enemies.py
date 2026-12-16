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
from paperborder import PAPER, dilate as pdilate, erode as perode
# M3(c): origami redesign. PAPER=1 (default) builds from art/enemies/raw/origami/ with ONE even-width off-white paper border
# (user option a) instead of the M2 ink ring; PAPER=0 rebuilds the M2 ink art from art/enemies/raw/.
PAPER_MODE = os.environ.get('PAPER', '1') == '1'
RAWDIR = os.path.join(HERE, 'raw', 'origami') if PAPER_MODE else os.path.join(HERE, 'raw')
PAPER_W = float(os.environ.get('PAPER_W', 6.0))   # border in texture px (~2.2 world px, same on-screen width as the cat)
ROOT = os.path.join(HERE, '..', '..')
OUT = os.path.join(ROOT, 'public', 'art', 'enemies')
PREV = os.path.join(HERE, 'preview')
os.makedirs(OUT, exist_ok=True); os.makedirs(PREV, exist_ok=True)
SS = 2
RING = 2.2          # extra ink outline, final texture px
TEXK = 2.75         # texture px per world px (the game draws ~2.75x smaller; crisp on hi-dpi)
tuning = json.load(open(os.path.join(ROOT, 'public', 'tuning.json')))

# key: (displayH world px, accent colour = tuning colour, name, poses)
# M2.12: `sheet` = (cols, rows, cell names in reading order, min component size as a fraction of the cell's biggest one). Each sheet is ONE
# GenerateImage render of the approved master (Agent Sprite Forge: anchor master -> per-action poses), re-sliced by connected components
# (create-game-assets: never trust a generated grid), converted to the master's pixel scale and feet-aligned on the shared anchor.
S4 = (2, 2, ['idle2', 'move1', 'move2', 'hurt'], 0.04)
S6 = (3, 2, ['idle2', 'move1', 'move2', 'windup', 'attack', 'hurt'], 0.04)
SPEC = {
    'inkblot':  dict(h=34, name='墨漬怪', sheet=(2, 2, ['idle2', 'move1', 'move2', 'hurt'], 0.004)),
    'scribe':   dict(h=38, name='抄寫靈', float=True, sheet=S6),
    'tome':     dict(h=44, name='厚書魔', sheet=(2, 2, ['idle2', 'move1', 'move2', 'hurt'], 0.06)),
    'spitter':  dict(h=34, name='噴墨靈', sheet=(3, 2, ['idle2', 'move1', 'move2', 'windup', 'attack', 'hurt'], 0.02)),
    'charger':  dict(h=32, name='衝撞蟲', sheet=S6),
    'bomber':   dict(h=31, name='爆墨蟲', sheet=(3, 2, ['idle2', 'move1', 'move2', 'windup', 'windup2', 'hurt'], 0.04)),
    'turret':   dict(h=40, name='墨砲台', sheet=(2, 2, ['idle2', 'windup', 'attack', 'hurt'], 0.06)),
    'guardian': dict(h=64, name='守門者', poses=['windup']),
    'boss':     dict(h=82, name='館長', poses=['windup']),
    'ember':    dict(h=38, name='餘燼抄寫員', sheet=S6),
    'worm':     dict(h=34, name='蠹蟲', sheet=S4),
}
if PAPER_MODE:
    # the origami pose sheets came back as 3x3 grids for some enemies: 'skip' cells are extra poses we do not use
    SPEC['spitter']['sheet'] = (3, 3, ['idle2', 'move1', 'move2', 'skip', 'skip', 'skip', 'windup', 'attack', 'hurt'], 0.05)
    SPEC['charger']['sheet'] = (3, 3, ['idle2', 'move1', 'move2', 'skip', 'skip', 'skip', 'windup', 'attack', 'hurt'], 0.05)
    SPEC['bomber']['sheet'] = (3, 3, ['idle2', 'move1', 'move2', 'windup', 'skip', 'skip', 'skip', 'windup2', 'hurt'], 0.05)
    SPEC['ember']['sheet'] = (3, 3, ['idle2', 'move1', 'move2', 'windup', 'skip', 'attack', 'skip', 'skip', 'hurt'], 0.05)
    SPEC['scribe']['sheet'] = (3, 2, ['idle2', 'move1', 'move2', 'windup', 'attack', 'hurt'], 0.03)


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


def resample_premul(img4, size, filt=Image.BICUBIC):
    """premultiplied resample to `size` (w, h) with an arbitrary filter (used to bring a sheet cell to the master's pixel scale)"""
    rgb = img4[..., :3] * (img4[..., 3:4] / 255.0)
    chans = [Image.fromarray(np.ascontiguousarray(rgb[..., i]).astype(np.float32), 'F').resize(size, filt) for i in range(3)]
    al = Image.fromarray(np.ascontiguousarray(img4[..., 3]).astype(np.float32), 'F').resize(size, filt)
    A = np.clip(np.array(al), 0, 255)
    R = np.stack([np.array(c) for c in chans], -1)
    R = np.where(A[..., None] > 0.5, R / np.maximum(A[..., None] / 255.0, 1e-3), 0)
    return np.clip(np.dstack([R, A]), 0, 255)


def label_components(m):
    from collections import deque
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
    return lab, np.array(sizes)


def sheet_cells(key_name, cols, rows, names, keep):
    """key one generated sheet, slice it into cells by connected components (not by trusting the grid lines): every component goes to
    the cell its centroid is in; inside a cell only components >= keep * the biggest one survive (drops stray sparks / speed lines)."""
    k = paper_key(Image.open(os.path.join(RAWDIR, f'{key_name}-sheet.jpg'))) if PAPER_MODE else key(Image.open(os.path.join(RAWDIR, f'{key_name}-sheet.jpg')), holes=True)
    H, W = k.shape[:2]; F = 4
    small = (np.asarray(Image.fromarray(np.clip(k[..., 3], 0, 255).astype('uint8')).resize((W // F, H // F), Image.BOX)) > 127)
    lab, sizes = label_components(small)
    Hs, Ws = small.shape
    cell_of = {}
    for i in range(1, len(sizes)):
        ys, xs = np.nonzero(lab == i)
        cell_of[i] = min(rows - 1, int(ys.mean() / Hs * rows)) * cols + min(cols - 1, int(xs.mean() / Ws * cols))
    out = {}
    for ci, nm in enumerate(names):
        if nm == 'skip': continue
        ids = [i for i, c in cell_of.items() if c == ci]
        if not ids: print('  !! empty cell', key_name, nm); continue
        big = max(sizes[i] for i in ids)
        kept = np.isin(lab, [i for i in ids if sizes[i] >= keep * big])
        km = np.asarray(Image.fromarray(shift_dilate(kept, 1).astype('uint8') * 255).resize((W, H), Image.NEAREST)) > 0
        img = k.copy(); img[..., 3] = np.where(km, k[..., 3], 0)
        ys, xs = np.nonzero(img[..., 3] > 127)
        y0, y1, x0, x1 = max(0, ys.min() - 8), min(H, ys.max() + 9), max(0, xs.min() - 8), min(W, xs.max() + 9)
        out[nm] = img[y0:y1, x0:x1]
    return out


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


def paper_key(pil, tol=90):
    """flat-background key for the origami masters: everything far from the corner colour is art (holes between legs included),
    eroded 1 px so blended background pixels never sit under the paper border; RGBA float array like inkcut.key."""
    rgb = np.asarray(pil.convert('RGB')).astype(np.float32)
    H, W = rgb.shape[:2]
    c = np.concatenate([rgb[:10, :10].reshape(-1, 3), rgb[:10, -10:].reshape(-1, 3), rgb[-10:, :10].reshape(-1, 3), rgb[-10:, -10:].reshape(-1, 3)])
    bg = np.median(c, 0)
    fg = np.abs(rgb - bg).sum(-1) >= tol
    fg = perode(pdilate(fg, 1.5), 1.5)      # close pinholes
    fg = perode(fg, 1.0)
    return np.dstack([rgb, np.where(fg, 255.0, 0.0)])


def keyed(path):
    if PAPER_MODE:
        k = paper_key(Image.open(path))
        small = Image.fromarray(np.clip(k[..., 3], 0, 255).astype('uint8')).resize((256, 256), Image.NEAREST)
        keepm = largest_components(np.asarray(small) / 255.0, 0.03)
        keepm = np.asarray(Image.fromarray(keepm.astype('uint8') * 255).resize(k.shape[1::-1], Image.NEAREST)) > 0
        k[..., 3] = np.where(keepm, k[..., 3], 0)
        return k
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
    master = keyed(os.path.join(RAWDIR, f'{key_name}.jpg'))
    poses = {'idle': master}
    for p in spec.get('poses', []):
        fp = os.path.join(RAWDIR, f'{key_name}-{p}.jpg')
        if os.path.exists(fp): poses[p] = keyed(fp)
    # M2.12: drawn frames from the pose sheet, brought to the master's pixel scale (mean sqrt-area ratio of the idle / walk cells)
    if spec.get('sheet'):
        cols, rows, names, keep = spec['sheet']
        cells = sheet_cells(key_name, cols, rows, names, keep)
        area = lambda a: float((a[..., 3] > 127).sum())
        ref = [nm for nm in ('idle2', 'move1', 'move2') if nm in cells]
        r = float(np.mean([np.sqrt(area(cells[nm]) / area(master)) for nm in ref]))
        print(f'  {key_name}: sheet cells {list(cells)} scale ratio cell/master {r:.2f}')
        for nm, c in cells.items():
            poses[nm] = resample_premul(c, (max(1, int(round(c.shape[1] / r))), max(1, int(round(c.shape[0] / r)))))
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
    pad = int(np.ceil(((PAPER_W if PAPER_MODE else RING) + 3) / scale))   # room for the ring + defringe skirt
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
        if PAPER_MODE:
            # ONE even paper border: exact disc dilation of the art silhouette in flat PAPER, art inside stays untouched
            ring = pdilate(m, PAPER_W * SS) & ~m
            for i in range(3): big[..., i] = np.where(m, big[..., i], PAPER[i])
            big[..., 3] = np.where(m | ring, 255, 0)
            fin = resize_premul(big, (tw, th))
        else:
            ring = shift_dilate(m, RING * SS) & ~m
            for i in range(3): big[..., i] = np.where(ring & (big[..., 3] < 255), INK[i], big[..., i])
            big[..., 3] = np.where(ring, 255, big[..., 3])
            fin = resize_premul(big, (tw, th))
            fin = defringe(fin, INK)
        if spec.get('rim') and not PAPER_MODE:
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


def make_states(k, spec, d, poses):
    """per-action clips (Agent Sprite Forge manifest): `frames` are keys of `poses` (same canvas, same anchor), fps = presentation rate,
    loop = cycle | pingpong | oneshot | hold, `ticks` = duration at 60 Hz. `eventsAt` = telegraph points in ticks from the state start:
    tell = the first tick the player may read it, hit = when the sim resolves the attack (the sim owns the real timing; this documents it)."""
    has = lambda n: n in poses
    fl = spec.get('float')
    idle = ['idle'] + (['idle2'] if has('idle2') else [])
    st = {
        'idle': {'frames': idle, 'fps': 2.2, 'loop': 'cycle', 'layerMotion': 'float' if fl else 'breathe', 'ticks': 96},
        'move': {'frames': (['move1', 'idle', 'move2', 'idle2' if has('idle2') else 'idle'] if has('move1') and has('move2') else idle),
                 'fps': 9 if not fl else 6, 'loop': 'cycle', 'layerMotion': 'float' if fl else 'waddle', 'ticks': 24},
    }
    wu = d.get('windupMs') or d.get('fuseMs')
    wt = round(wu * 0.06) if wu else None
    win = [n for n in ('windup', 'windup2') if has(n)]
    st['windup'] = {'frames': win, 'fps': 8, 'loop': 'cycle' if len(win) > 1 else 'hold', 'layerMotion': 'crouch+shake',
                    'pose': 'windup' if has('windup') else None, 'events': ['tell'], 'ticks': wt,
                    'eventsAt': {'tell': 0, 'hit': wt} if wt else None}
    act = 'attack' if has('attack') else ('windup' if has('windup') and spec.get('poses') else None)
    st['act'] = {'frames': [act] if act else [], 'loop': 'oneshot', 'layerMotion': 'stretch+lunge', 'pose': act, 'events': ['hit'],
                 'holdMs': 160 if has('attack') else None}
    st['recover'] = {'frames': ['idle'], 'loop': 'hold', 'layerMotion': 'sag'}
    st['hurt'] = {'frames': ['hurt'] if has('hurt') else [], 'loop': 'oneshot', 'layerMotion': 'flash+recoil', 'ticks': 9, 'holdMs': 140}
    st['dead'] = {'frames': [], 'loop': 'oneshot', 'layerMotion': 'squash-out', 'ticks': 14}
    return st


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
        if not os.path.exists(os.path.join(RAWDIR, f'{k}.jpg')): print('missing', k); continue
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
            'states': make_states(k, spec, d, r['poses']),
            'billboard': {'file': r['poses']['idle']['file'], 'pivot': r['anchor'], 'worldH': spec['h']},
            'model3d': None,
            'src': (f'art/enemies/raw/origami/{k}.jpg (GenerateImage, M3 origami style sheet)' if PAPER_MODE else f'art/enemies/raw/{k}.jpg (GenerateImage, style ref art/hero v3)'),
            **({'paperBorder': {'color': list(PAPER), 'widthPx': PAPER_W}} if PAPER_MODE else {}),
        }
    json.dump(frag, open(frag_path, 'w'), indent=1, ensure_ascii=False)
    if not only: preview(results)
