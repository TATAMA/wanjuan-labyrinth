"""Shared cut-out helpers for 萬卷迷城 ink art (M2.10/M2.11). Pure numpy + Pillow.

Rule (user, M2.10): NO white / light fringe around any cut-out. So every sprite goes through
  1. key()       flat chroma-green background -> alpha, with colour DECONTAMINATION (un-mix the key colour out of soft edge
                 pixels instead of just clamping green), connected-to-border flood so greens inside the art survive;
  2. defringe()  on the OUTER silhouette edge only: erode the faint alpha skirt, pull every semi-transparent edge pixel toward the
                 ink outline colour, and give fully transparent pixels the ink RGB (so any bilinear sampling bleeds ink, never
                 white/green);
  3. edge_stats() the automated check: near-white (or green) pixels with partial alpha on the silhouette border must be ~0.
"""
import numpy as np
from PIL import Image

INK = (8, 6, 14)


def border_key(a):
    return np.median(np.concatenate([a[:8].reshape(-1, 3), a[-8:].reshape(-1, 3), a[:, :8].reshape(-1, 3), a[:, -8:].reshape(-1, 3)]), axis=0)


def flood(near):
    bg = np.zeros_like(near)
    bg[0, :] = near[0, :]; bg[-1, :] = near[-1, :]; bg[:, 0] = near[:, 0]; bg[:, -1] = near[:, -1]
    while True:
        n = bg.copy()
        n[1:, :] |= bg[:-1, :]; n[:-1, :] |= bg[1:, :]; n[:, 1:] |= bg[:, :-1]; n[:, :-1] |= bg[:, 1:]
        n &= near
        if (n == bg).all():
            return bg
        bg = n


def key(rgb_img, lo=45, hi=105, near_d=70, holes=False):
    """RGB image on flat chroma green -> float RGBA (0..255) with decontaminated edges.
    holes=True: enclosed gaps of (almost exactly) the key colour, e.g. between an arm and the body, are keyed out too."""
    a = np.asarray(rgb_img.convert('RGB')).astype(np.float64)
    k = border_key(a)
    d = np.sqrt(((a - k) ** 2).sum(2))
    bg = flood(d < near_d)
    alpha = np.clip((d - lo) / (hi - lo), 0, 1)
    alpha[bg & (d < lo)] = 0
    alpha[~bg & (d < near_d)] = 1        # key-ish colours not connected to the border are part of the art
    if holes:
        hole = flood_regions(d < lo, min_px=60)
        alpha[hole] = 0
        soft = ~bg & ~hole & (d < near_d) & dilate(hole, 3)
        alpha[soft] = np.clip((d[soft] - lo) / (hi - lo), 0, 1)
    alpha[d > hi] = 1
    # decontaminate: observed = a*fg + (1-a)*key  ->  fg = (observed - (1-a)*key) / a
    am = np.maximum(alpha, 1e-3)[..., None]
    fg = np.where(alpha[..., None] < 1, (a - (1 - am) * k) / am, a)
    fg = np.clip(fg, 0, 255)
    # residual green spill: green above max(r, b) on soft pixels
    r, g, b = fg[..., 0], fg[..., 1], fg[..., 2]
    if k[1] > max(k[0], k[2]):           # green key: green above max(r, b)
        fg[..., 1] = np.where(alpha < 1, np.minimum(g, np.maximum(r, b) * 1.02 + 2), g)
    elif k[0] > k[1] and k[2] > k[1]:    # magenta key: the part of r and b above g
        ex = np.clip(np.minimum(r, b) - g * 1.02 - 2, 0, None)
        fg[..., 0] = np.where(alpha < 1, r - ex, r); fg[..., 2] = np.where(alpha < 1, b - ex, b)
    return np.dstack([fg, alpha * 255.0])


def dilate(m, r):
    out = m.copy()
    for _ in range(r):
        n = out.copy()
        n[1:, :] |= out[:-1, :]; n[:-1, :] |= out[1:, :]; n[:, 1:] |= out[:, :-1]; n[:, :-1] |= out[:, 1:]
        out = n
    return out


def flood_regions(m, min_px=60):
    """pixels of m that belong to a connected region of at least min_px pixels"""
    from collections import deque
    H, W = m.shape
    seen = np.zeros_like(m); out = np.zeros_like(m)
    for y0, x0 in zip(*np.nonzero(m)):
        if seen[y0, x0]: continue
        q = deque([(y0, x0)]); seen[y0, x0] = True; pts = []
        while q:
            y, x = q.popleft(); pts.append((y, x))
            for yy, xx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                if 0 <= yy < H and 0 <= xx < W and m[yy, xx] and not seen[yy, xx]:
                    seen[yy, xx] = True; q.append((yy, xx))
        if len(pts) >= min_px:
            ys, xs = zip(*pts); out[list(ys), list(xs)] = True
    return out


def neighbours_transparent(al, thr=8):
    t = al <= thr
    n = np.zeros_like(t)
    n[1:, :] |= t[:-1, :]; n[:-1, :] |= t[1:, :]; n[:, 1:] |= t[:, :-1]; n[:, :-1] |= t[:, 1:]
    return n


def defringe(img, ink=INK, outer=None, erode=0.22, pull=1.0):
    """img float RGBA 0..255. outer: bool mask of pixels allowed to change (default: the whole outer edge band)."""
    out = img.astype(np.float64).copy()
    al = out[..., 3] / 255.0
    edge = (al < 0.999) if outer is None else (outer & (al < 0.999))
    # 1) erode the faint skirt and re-normalise what is left (sharper, no grey/green haze)
    na = np.clip((al - erode) / (1 - erode), 0, 1)
    al2 = np.where(edge, na, al)
    # 2) pull semi-transparent edge colour toward the ink outline (the drawn edge IS ink in this style)
    w = np.where(edge, pull * (1 - al2) ** 0.5, 0)[..., None]
    w = np.where(edge[..., None] & (al2[..., None] < 0.999), np.maximum(w, 0.35 * pull), w)
    ink3 = np.array(ink, dtype=np.float64)
    out[..., :3] = out[..., :3] * (1 - w) + ink3 * w
    # 3) transparent pixels carry ink RGB (bilinear sampling bleeds ink, never white / key green)
    out[..., :3] = np.where((al2 <= 0)[..., None], ink3, out[..., :3])
    out[..., 3] = al2 * 255.0
    return out


def edge_stats(rgba_u8, light=170, partial_only=False):
    """Border pixels = visible pixels touching (near-)transparent ones. Returns counts of light / green ones among them."""
    a = rgba_u8.astype(np.float64)
    al = a[..., 3]
    vis = al > 8
    border = vis & neighbours_transparent(np.pad(al, 1))[1:-1, 1:-1]   # outside the canvas counts as transparent (same as scripts/edge-check.mjs)
    if partial_only:
        border &= al < 250
    lum = 0.299 * a[..., 0] + 0.587 * a[..., 1] + 0.114 * a[..., 2]
    light_px = border & (lum > light)
    green_px = border & (a[..., 1] > a[..., 0] + 40) & (a[..., 1] > a[..., 2] + 40)
    magenta_px = border & (a[..., 0] > a[..., 1] + 60) & (a[..., 2] > a[..., 1] + 60)
    return {'border': int(border.sum()), 'light': int(light_px.sum()), 'green': int(green_px.sum()), 'magenta': int(magenta_px.sum()),
            'lightFrac': float(light_px.sum()) / max(1, int(border.sum()))}


def load_rgba(path):
    return np.asarray(Image.open(path).convert('RGBA')).astype(np.float64)


def save_rgba(arr, path):
    Image.fromarray(np.clip(arr, 0, 255).round().astype('uint8'), 'RGBA').save(path, optimize=True)


def halo_stats(rgba_u8, band=3.0):
    """M2.13 dark-halo / partial-alpha dirt check (the light-pixel check misses coloured or dark fringes).
    Looks at the OUTER band: pixels that touch the outside (transparent) within `band` px and are not part of the solid interior.
    Reports
      rimColour : outer-band pixels that are semi-transparent (alpha 20..235) AND clearly not ink-dark (a coloured rim / key tint),
      skirt     : faint pixels (alpha 8..90) anywhere outside the solid silhouette (semi-transparent dirt / haze),
      jagged    : share of outer-band partial-alpha pixels, i.e. how soft the edge is (informational).
    A clean cut-out has an ink-dark outer edge: rimColour == 0 and skirt small."""
    a = np.asarray(rgba_u8).astype(np.float64)
    a = np.pad(a, ((2, 2), (2, 2), (0, 0)))
    al = a[..., 3]
    lum = 0.299 * a[..., 0] + 0.587 * a[..., 1] + 0.114 * a[..., 2]
    solid = al > 235
    outside = al <= 8
    near_out = outside.copy()
    R = int(np.ceil(band))
    for dy in range(-R, R + 1):
        for dx in range(-R, R + 1):
            if dx * dx + dy * dy <= band * band:
                near_out |= np.roll(np.roll(outside, dy, 0), dx, 1)
    outer = near_out & (al > 8)
    rim = outer & (al < 235) & (lum > 40)
    skirt = (al > 8) & (al <= 90)
    part = outer & (al < 235)
    return {'outer': int(outer.sum()), 'rimColour': int(rim.sum()), 'skirt': int(skirt.sum()),
            'partialFrac': round(float(part.sum()) / max(1, int(outer.sum())), 3)}
