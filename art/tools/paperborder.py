"""M3 papercraft cut-out helpers (Pillow + numpy only).
The user picked border option (a): every papercraft sprite gets ONE clean, even-width, warm off-white paper border, drawn
by us (not the generator's uneven sticker edge). Pipeline: key the flat background -> strip the generator's own sticker border
-> keep the core art -> re-draw the border as an exact disc dilation of the core in one flat PAPER colour -> premultiplied
downscale, so the antialiased outer pixels carry the paper colour (never a dark / coloured / background fringe)."""
import numpy as np
from PIL import Image

PAPER = (241, 233, 214)          # warm off-white paper (exact colour; scripts/paper-border-check.mjs looks for it)


def dilate(m, r):
    """binary dilation by a disc of radius r (px), numpy shifts (no scipy)."""
    out = m.copy(); R = int(np.ceil(r))
    H, W = m.shape
    P = np.pad(m, R)
    for dy in range(-R, R + 1):
        for dx in range(-R, R + 1):
            if (dx or dy) and dx * dx + dy * dy <= r * r:
                out |= P[R + dy:R + dy + H, R + dx:R + dx + W]
    return out


def erode(m, r):
    return ~dilate(~m, r)


def grow_within(seed, allowed, steps):
    """geodesic flood: grow seed 1 px at a time inside `allowed`, at most `steps` px."""
    cur = seed & allowed
    for _ in range(steps):
        nxt = dilate(cur, 1.0) & allowed
        if (nxt == cur).all(): break
        cur = nxt
    return cur


def largest_parts(m, keep_frac=0.02):
    """drop specks: keep connected components bigger than keep_frac of the largest (4-neighbour labels via PIL-free BFS)."""
    H, W = m.shape
    lab = np.zeros((H, W), np.int32); n = 0; sizes = [0]
    ys, xs = np.nonzero(m)
    for y, x in zip(ys, xs):
        if lab[y, x]: continue
        n += 1; stack = [(y, x)]; lab[y, x] = n; s = 0
        while stack:
            cy, cx = stack.pop(); s += 1
            for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                if 0 <= ny < H and 0 <= nx < W and m[ny, nx] and not lab[ny, nx]:
                    lab[ny, nx] = n; stack.append((ny, nx))
        sizes.append(s)
    if n == 0: return m
    big = max(sizes)
    keep = np.array([False] + [s >= big * keep_frac for s in sizes[1:]])
    return keep[lab]


def key_flat_bg(rgb, tol=60):
    """foreground mask of an image on a flat background (colour sampled at the corners), background must touch the edge."""
    H, W = rgb.shape[:2]
    corners = np.concatenate([rgb[:12, :12].reshape(-1, 3), rgb[:12, -12:].reshape(-1, 3), rgb[-12:, :12].reshape(-1, 3), rgb[-12:, -12:].reshape(-1, 3)])
    bg = np.median(corners, 0)
    d = np.abs(rgb.astype(np.float32) - bg).sum(-1)
    near = d < tol
    edge = np.zeros_like(near); edge[0, :] = edge[-1, :] = edge[:, 0] = edge[:, -1] = True
    outside = grow_within(edge & near, near, max(H, W))
    return ~outside, bg


def strip_sticker(rgb, fg, max_w=34, tol=48, sticker_w=None):
    """remove the generator's own light sticker border. sticker_w: erode the silhouette by that many px first (the generated
    sticker is roughly even, and its inner shadow line stops a colour flood); then flood the light remnants up to max_w."""
    ring = fg & ~erode(fg, 3)
    sticker = np.median(rgb[ring & (rgb.sum(-1) > 500)].reshape(-1, 3), 0) if (ring & (rgb.sum(-1) > 500)).sum() > 50 else np.array(PAPER, float)
    light = fg & (np.abs(rgb.astype(np.float32) - sticker).sum(-1) < tol)
    outside = ~fg
    border = grow_within(dilate(outside, 1.0) & light, light, max_w)
    core = fg & ~border
    if sticker_w:
        core &= erode(fg, sticker_w)
        lite = core & (np.abs(rgb.astype(np.float32) - sticker).sum(-1) < tol)
        core &= ~grow_within(dilate(~core, 1.0) & lite, lite, 8)
    core = erode(dilate(core, 2), 2)          # close pinholes
    core = dilate(erode(core, 2), 2) & core   # open: drop 1-2 px slivers left along the cut
    return largest_parts(core, 0.01), sticker


def resize_premul(img4, size, method=Image.BOX):
    # BOX (area average): no Lanczos ringing, so no overshoot colours and no stray faint pixels outside the paper edge
    rgb = img4[..., :3] * (img4[..., 3:4] / 255.0)
    chans = [Image.fromarray(np.ascontiguousarray(rgb[..., i]).astype(np.float32), 'F').resize(size, method) for i in range(3)]
    al = Image.fromarray(np.ascontiguousarray(img4[..., 3]).astype(np.float32), 'F').resize(size, method)
    A = np.clip(np.array(al), 0, 255)
    R = np.stack([np.array(c) for c in chans], -1)
    R = np.where(A[..., None] > 0.5, R / np.maximum(A[..., None] / 255.0, 1e-3), 0)
    return np.clip(np.dstack([R, A]), 0, 255)


def paper_layer(rgb_ss, core_ss, width_ss, full_core_ss=None):
    """RGBA at supersampled size: core art + flat PAPER ring of width_ss around the (full) silhouette.
    full_core_ss: the whole character silhouette, so a layer only gets border where it is on the OUTSIDE of the character."""
    full = core_ss if full_core_ss is None else full_core_ss
    halo = dilate(full, width_ss) & ~full
    # this layer's share of the ring: ring pixels closer to this layer than to other parts
    mine = dilate(core_ss, width_ss + 1) & halo
    out = np.zeros(core_ss.shape + (4,), np.float32)
    out[..., :3] = PAPER
    out[core_ss, :3] = rgb_ss[core_ss]
    out[..., 3] = np.where(core_ss | mine, 255, 0)
    return out


def border_stats(u8, paper=PAPER, tol=10):
    """width of the paper ring at each outer contour pixel (px), for the uniformity check. Returns dict."""
    a = u8[..., 3] > 127
    pap = a & (np.abs(u8[..., :3].astype(int) - np.array(paper)).max(-1) <= tol)
    core = a & ~pap
    contour = a & ~erode(a, 1.0)
    # BFS distance from core over the opaque region
    dist = np.full(a.shape, 1e9); cur = core.copy(); dist[cur] = 0; k = 0
    while True:
        k += 1
        nxt = dilate(cur, 1.0) & a & ~cur
        if not nxt.any() or k > 60: break
        dist[nxt] = k; cur |= nxt
    w = dist[contour]; w = w[w < 1e8]
    if not len(w): return {'n': 0}
    med = float(np.median(w))
    return {'n': int(len(w)), 'median': med, 'p05': float(np.percentile(w, 5)), 'p95': float(np.percentile(w, 95)),
            'within1': float(np.mean(np.abs(w - med) <= 1.0))}
