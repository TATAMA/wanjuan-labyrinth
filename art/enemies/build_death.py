#!/usr/bin/env python3
"""M2.12 death animation frames, drawn procedurally FROM the shipped sprites (free tools only: numpy + Pillow, no generation).
  ordinary enemies: INK DISSOLVE  (squash toward the floor, the body erodes top-down into blotches whose front is always ink-dark,
                    own-colour droplets fly up, an ink puddle with an own-colour rim spreads at the feet and fades)
  guardian / boss : PAGE TEAR     (an ink crack runs through the body, the two halves tear apart along a jagged cut outlined in ink,
                    topple outward, own-colour scraps flutter off, a puddle is left)
Every frame has the SAME canvas and the SAME anchor as the enemy's other poses (shared feet anchor). No white / cream / light
pixel is ever introduced on a silhouette border (the dissolve front and the tear edge are ink; scraps are cut from the sprite itself).
Writes public/art/enemies/<key>-dead<N>.png and adds poses + states.dead to the enemy manifest fragment.
Usage: python3 art/enemies/build_death.py   (after build_enemies.py, before art/tools/build_manifest.py)"""
import json, math, os, sys
import numpy as np
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'tools'))
from inkcut import edge_stats, INK
ROOT = os.path.join(HERE, '..', '..')
OUT = os.path.join(ROOT, 'public', 'art', 'enemies')
tuning = json.load(open(os.path.join(ROOT, 'public', 'tuning.json')))
frag_path = os.path.join(OUT, 'manifest-fragment.json')
frag = json.load(open(frag_path))
BOSSES = ('guardian', 'boss')
INKA = np.array(INK, np.float64)


def rgb(h):
    return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], np.float64)


def dominant(img, accent):
    a = img[..., 3] > 200
    r, g, b = img[..., 0], img[..., 1], img[..., 2]
    mx = np.maximum(np.maximum(r, g), b); mn = np.minimum(np.minimum(r, g), b)
    sat = (mx - mn) / np.maximum(mx, 1); lum = 0.299 * r + 0.587 * g + 0.114 * b
    m = a & (sat > 0.3) & (lum > 40) & (lum < 170)
    return img[m][:, :3].mean(0) if m.sum() > 30 else accent


def noise(H, W, seed, scale):
    """blotchy 0..1 field: blurred random, rank-normalised"""
    rng = np.random.default_rng(seed)
    h, w = max(2, H // scale), max(2, W // scale)
    n = Image.fromarray((rng.random((h, w)) * 255).astype('uint8')).resize((W, H), Image.BICUBIC)
    n = np.asarray(n).astype(np.float64)
    r = n.ravel().argsort().argsort().reshape(n.shape) / n.size
    return r


def disc(H, W, cx, cy, rx, ry):
    """soft (1 px AA) filled ellipse alpha"""
    ys, xs = np.mgrid[0:H, 0:W]
    d = np.sqrt(((xs - cx) / max(rx, 0.1)) ** 2 + ((ys - cy) / max(ry, 0.1)) ** 2)
    return np.clip((1 - d) * min(rx, ry) + 0.5, 0, 1)


def over(dst, src_rgb, src_a):
    """straight-alpha 'over' of a colour (rgb array/tuple) with alpha plane onto dst RGBA"""
    a = src_a[..., None]; da = dst[..., 3:4] / 255.0
    oa = a + da * (1 - a)
    col = (np.asarray(src_rgb) * a + dst[..., :3] * da * (1 - a)) / np.maximum(oa, 1e-6)
    dst[..., :3] = np.where(oa > 1e-6, col, dst[..., :3]); dst[..., 3:4] = oa * 255
    return dst


def shift_dilate(m, r):
    out = m.copy(); R = int(np.ceil(r))
    for dy in range(-R, R + 1):
        for dx in range(-R, R + 1):
            if dx * dx + dy * dy <= r * r and (dx or dy):
                out |= np.roll(np.roll(m, dy, 0), dx, 1)
    return out


def finish(img):
    """transparent pixels carry the ink colour (no white / key bleed under any later bilinear sampling)"""
    img[..., :3] = np.where((img[..., 3:4] <= 0.5), INKA, np.clip(img[..., :3], 0, 255))
    img[..., 3] = np.clip(img[..., 3], 0, 255)
    return img


def puddle(H, W, ax, ay, w, t, base, accent, fade=1.0):
    """ink puddle at the feet: ink fill tinted with the enemy colour, ink outline, own-colour rim, a darker-own-hue gloss"""
    ry = max(2.0, w * 0.17) * (0.3 + 0.7 * min(1, t * 1.6)); rx = w / 2 * (0.25 + 0.75 * min(1, t * 1.6))
    cy = min(ay - ry * 0.35, H - 1.5 - ry - 2.6)          # the whole puddle (incl. its outline) stays inside the canvas: nothing is clipped at the border
    rx = min(rx, (W / 2 - 3.5) , ax - 3.5, W - ax - 3.5)
    out = np.zeros((H, W, 4)); out[..., :3] = INKA
    ring = disc(H, W, ax, cy, rx + 1.4, ry + 1.0)
    fill = disc(H, W, ax, cy, rx, ry)
    over(out, INKA, disc(H, W, ax, cy, rx + 2.4, ry + 2.0))                              # ink outline OUTSIDE the rim (the silhouette border is always ink)
    over(out, accent * 0.9, np.clip(ring - fill, 0, 1) * 0.85)                           # own-colour rim
    over(out, INKA * 0.7 + base * 0.3, fill)                                           # ink-dark puddle with a hint of the body colour
    over(out, np.clip(base * 1.1, 0, 255), disc(H, W, ax - rx * 0.25, cy - ry * 0.25, rx * 0.35, ry * 0.3) * 0.55)  # gloss in the OWN hue
    out[..., 3] *= fade
    return out


def ink_dissolve(spr, ax, ay, accent, n=5, seed=1):
    H, W = spr.shape[:2]
    ys, xs = np.nonzero(spr[..., 3] > 127)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    fig = spr[y0:y1, x0:x1].copy(); fh, fw = fig.shape[:2]
    base = dominant(spr, accent)
    nz = noise(H, W, seed, 6)
    rng = np.random.default_rng(seed + 7)
    drops = [(rng.uniform(0.2, 0.8), rng.uniform(0.1, 0.8), rng.uniform(-1, 1), rng.uniform(0.6, 1.4), rng.uniform(1.4, 2.8)) for _ in range(9)]
    frames = []
    for k in range(1, n + 1):
        t = k / n
        sy = 1 - 0.72 * t ** 0.85; sx = 1 + 0.32 * t
        nh, nw = max(2, int(round(fh * sy))), max(2, int(round(fw * sx)))
        sc = np.asarray(Image.fromarray(fig.astype('uint8'), 'RGBA').resize((nw, nh), Image.BILINEAR)).astype(np.float64)
        canvas = np.zeros((H, W, 4)); canvas[..., :3] = INKA
        px = int(round(ax - nw / 2 - (ax - (x0 + x1) / 2) * sx)); py = int(round(ay - nh))
        sx0, sy0 = max(0, px), max(0, py)
        canvas[sy0:py + nh, sx0:px + nw] = sc[sy0 - py:, sx0 - px:][:H - sy0, :W - sx0][:canvas[sy0:py + nh, sx0:px + nw].shape[0], :canvas[sy0:py + nh, sx0:px + nw].shape[1]]
        # dissolve: score = blotchy noise + height (top goes first); a pixel survives while score > threshold
        yy = np.mgrid[0:H, 0:W][0]
        rel = np.clip((yy - py) / max(1, nh), 0, 1)             # 0 top .. 1 bottom of the squashed figure
        score = 0.55 * nz + 0.45 * rel
        thr = -0.05 + 1.1 * t ** 1.1
        keep = (canvas[..., 3] > 127) & (score > thr)
        # ink front: everything within ~1.6 px of the eaten region (and of the body edge) turns ink, so the cut is dark, never light
        front = shift_dilate(~keep, 1.6) & keep
        al = np.where(keep, canvas[..., 3], 0.0)
        canvas[..., :3] = np.where(front[..., None], INKA, canvas[..., :3]); canvas[..., 3] = al
        # soften: 1 px blur of alpha only where the original alpha was partial (keeps the outline crisp)
        out = puddle(H, W, ax, ay, fw * 0.95, t, base, accent, fade=1.0 if k < n else 0.7)
        over(out, canvas[..., :3], canvas[..., 3] / 255.0)
        # own-colour droplets flying up / out
        if k < n:
            for (rx0, ry0, vx, vy, r) in drops:
                dx = ax + (rx0 - 0.5) * fw * 0.9 + vx * fw * 0.35 * t
                dy = ay - ((1 - ry0) * fh * 0.55 * (1 - 0.5 * t) + vy * fh * 0.55 * math.sin(math.pi * min(1, t * 1.15)))
                if not (3 < dx < W - 3 and 3 < dy < H - 3): continue
                rr = r * (1.0 - 0.35 * t)
                over(out, INKA, disc(H, W, dx, dy, rr + 1.0, rr + 1.0))
                over(out, base, disc(H, W, dx, dy, rr, rr))
        frames.append(finish(out))
    return frames


def jag(y, H0, cx, amp, seed):
    rng = np.random.default_rng(seed)
    ys = np.linspace(0, 1, 13)
    xs = cx + amp * (np.sin(ys * 7.0) * 0.6 + rng.uniform(-1, 1, ys.size) * 0.9)
    return np.interp(y, ys * H0, xs)


def page_tear(spr, ax, ay, accent, n=6, seed=3):
    H, W = spr.shape[:2]
    ys, xs = np.nonzero(spr[..., 3] > 127)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    cx = (x0 + x1) / 2.0; fh = y1 - y0; fw = x1 - x0
    base = dominant(spr, accent)
    yy, xx = np.mgrid[0:H, 0:W]
    cut = jag(yy - y0, fh, cx, fw * 0.07, seed)
    left = xx < cut
    rng = np.random.default_rng(seed + 5)
    scraps = [(rng.uniform(-0.5, 0.5), rng.uniform(0.1, 0.9), rng.uniform(-1, 1), rng.uniform(0.5, 1.3), rng.uniform(2.2, 4.2), rng.uniform(0, 3.14)) for _ in range(14)]
    fr = []
    for k in range(1, n + 1):
        t = k / n
        out = puddle(H, W, ax, ay, fw * 0.8, max(0, (t - 0.35) / 0.65), base, accent, fade=min(1, t * 1.4) * (1.0 if k < n else 0.7)) if t > 0.35 else np.zeros((H, W, 4))
        if t <= 0.35: out[..., :3] = INKA
        fade = 1.0 if t < 0.62 else max(0.0, 1 - (t - 0.62) / 0.42)
        def halves(mult):
            acc = np.zeros((H, W, 4)); acc[..., :3] = INKA
            for side in (0, 1):
                m = left if side == 0 else ~left
                half = spr.copy(); half[..., 3] = np.where(m, spr[..., 3], 0)
                # the torn edge: ink band along the cut (never a light paper edge)
                band = (np.abs(xx - cut) < 2.0) & (half[..., 3] > 0)
                half[..., :3] = np.where(band[..., None], INKA, half[..., :3])
                half[..., :3] = np.where(half[..., 3:4] <= 0, INKA, half[..., :3])
                g = (0.6 + 12 * t ** 1.4) * (-1 if side == 0 else 1) * mult        # the halves part
                th = (1.5 + 30 * t ** 1.7) * (1 if side == 0 else -1) * mult      # and topple outward (PIL: positive = counter-clockwise)
                piv = (ax + (-0.25 if side == 0 else 0.25) * fw, ay)
                im = Image.fromarray(np.clip(half, 0, 255).astype('uint8'), 'RGBA')
                im = im.rotate(th, resample=Image.BICUBIC, center=piv, translate=(g, 3 * t * mult))
                h2 = np.asarray(im).astype(np.float64)
                h2[..., 3] *= fade
                over(acc, h2[..., :3], h2[..., 3] / 255.0)
            return acc
        for mult in (1.0, 0.85, 0.7, 0.55, 0.4, 0.28, 0.15):     # nothing may touch the canvas border (no clipped, hard-cut edges)
            hv = halves(mult); a = hv[..., 3]
            if max(a[0].max(), a[-1].max(), a[:, 0].max(), a[:, -1].max()) <= 8: break
        over(out, hv[..., :3], hv[..., 3] / 255.0)
        # crack on the first frame(s): a jagged ink line through the intact body
        if k == 1:
            crack = (np.abs(xx - cut) < 1.6) & (yy >= y0 + fh * 0.05) & (yy <= y1 - fh * 0.02) & (spr[..., 3] > 127)
            over(out, INKA, crack.astype(np.float64))
        # scraps cut from the sprite's own colours, fluttering up and out
        if 0.3 < t < 1.0:
            sa = min(1, (1.0 - t) / 0.35) if t > 0.65 else 1.0
            for (ox, oy, vx, vy, r, rot) in scraps:
                sxp = ax + ox * fw * 0.9 + vx * fw * 0.5 * (t - 0.25)
                syp = ay - (1 - oy) * fh * 0.7 - vy * fh * 0.35 * math.sin(math.pi * min(1, (t - 0.25) / 0.75)) + 14 * (t - 0.25) ** 2 * 10
                if not (4 < sxp < W - 4 and 4 < syp < H - 4): continue
                col = spr[int(np.clip(y0 + oy * fh, 0, H - 1)), int(np.clip(x0 + (ox + 0.5) * fw, 0, W - 1)), :3]
                if spr[int(np.clip(y0 + oy * fh, 0, H - 1)), int(np.clip(x0 + (ox + 0.5) * fw, 0, W - 1)), 3] < 128: col = base
                a = rot + t * 5 * (1 if vx > 0 else -1)
                dx, dy = np.cos(a), np.sin(a)
                u = ((xx - sxp) * dx + (yy - syp) * dy) / r; v = (-(xx - sxp) * dy + (yy - syp) * dx) / (r * 0.7)
                inner = np.clip((1 - np.maximum(np.abs(u), np.abs(v))) * r * 0.7 + 0.5, 0, 1)
                outer = np.clip((1.45 - np.maximum(np.abs(u), np.abs(v))) * r * 0.7 + 0.5, 0, 1)
                over(out, INKA, outer * sa); over(out, col, inner * sa)
        fr.append(finish(out))
    return fr


def main():
    for k, e in frag['entities'].items():
        key = k.split(':')[1]
        spr = np.asarray(Image.open(os.path.join(ROOT, 'public', e['poses']['idle'])).convert('RGBA')).astype(np.float64)
        ax, ay = e['anchor']
        accent = rgb(tuning['enemyTypes'][key]['color'])
        boss = key in BOSSES
        frames = page_tear(spr, ax, ay, accent) if boss else ink_dissolve(spr, ax, ay, accent, seed=hash(key) % 1000 if False else (sum(map(ord, key)) % 97))
        names = []
        for i, f in enumerate(frames, 1):
            u8 = np.clip(f, 0, 255).round().astype('uint8')
            nm = f'{key}-dead{i}'
            Image.fromarray(u8, 'RGBA').save(os.path.join(OUT, nm + '.png'), optimize=True)
            st = edge_stats(u8)
            if st['light'] or st['green'] or st['magenta']: print('  !! edge', nm, st)
            e['poses'][f'dead{i}'] = f'art/enemies/{nm}.png'; names.append(f'dead{i}')
        e['states']['dead'] = {'frames': names, 'fps': 7 if boss else 11, 'loop': 'oneshot', 'layerMotion': 'page-tear' if boss else 'ink-dissolve',
                               'ticks': round(len(names) / (7 if boss else 11) * 60), 'presentationOnly': True,
                               'notes': 'plays on a ghost view AFTER the sim has removed the entity: no input lock, no collision, no effect on combat timing'}
        print(key, len(names), 'death frames', 'page-tear' if boss else 'ink-dissolve')
    json.dump(frag, open(frag_path, 'w'), indent=1, ensure_ascii=False)


if __name__ == '__main__':
    main()
