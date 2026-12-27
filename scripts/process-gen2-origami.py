#!/usr/bin/env python3
"""
Post-process the 16 Gen-1-matched 3D origami enemy renders into clean sprites
with exact 6px #f1e9d6 cut-paper borders, 12 animation poses each (192 PNGs),
and updated public/art/manifest.json entries.
"""
import json, os
import numpy as np
from PIL import Image, ImageFilter

RAW_DIR = "/workspace/wanjuan-labyrinth-shots-m3/dec27-gen2-redraw/raw"
OUT_DIR = "/workspace/wanjuan-labyrinth/public/art/enemies"
MANIFEST_PATH = "/workspace/wanjuan-labyrinth/public/art/manifest.json"
PAPER_RGB = (241, 233, 214)
BORDER_W = 6

# (id, zh_name, accent, displayH, hitbox, chroma_mode, target_core_max_dim)
# Gen-1 core sizes are ~90..135 px (before 12px border + 8px pad -> ~110..155 px total)
ENEMIES = [
    # Floor 1
    ("bookmark",    "書籤刃靈", "#b03038", 36, 22, "green",   112),
    ("scrollcrab",  "卷軸蟹",   "#c49a5a", 34, 24, "green",   120),
    ("papermoth",   "書頁蛾",   "#c8b07a", 36, 22, "green",   118),
    # Floor 2
    ("inkroller",   "滾筒印魔", "#2c3e80", 36, 26, "green",   110),
    ("nibhopper",   "鋼筆尖跳蚤","#607898", 34, 20, "green",  112),
    ("pressgolem",  "活字壓塊", "#58667e", 42, 28, "green",   122),
    # Floor 3 (magenta chroma key so sage green cardstock has zero spill)
    ("shredder",    "裁紙剪魔", "#548660", 36, 24, "magenta", 116),
    ("indexowl",    "索引紙梟", "#60926c", 38, 24, "magenta", 112),
    ("stampgolem",  "封印章偶", "#8a4c30", 40, 26, "magenta", 114),
    # Floor 4
    ("waxknight",   "蠟封騎士", "#763676", 40, 26, "green",   120),
    ("censerbat",   "香爐摺蝠", "#6c2e6c", 36, 22, "green",   122),
    ("sealgorgon",  "印蠟渦靈", "#a82c4e", 38, 24, "green",   116),
    # Floor 5
    ("astrolabe",   "星盤紙偶", "#d4a440", 38, 24, "green",   116),
    ("gildedcrane", "金箔紙鶴", "#d8c89c", 38, 22, "green",   120),
    ("starprism",   "星紋稜鏡", "#2c3e86", 40, 24, "green",   116),
    ("lexicon",     "星典法書", "#262e62", 42, 26, "green",   120),
]

POSES = ["idle", "idle2", "move1", "move2", "windup", "attack", "hurt", "dead1", "dead2", "dead3", "dead4", "dead5"]

def exact_edt_2d(binary_mask):
    """Exact squared Euclidean distance transform in pure numpy (Meijster/Felzenszwalb)."""
    INF = 1e9
    f = np.where(binary_mask, 0.0, INF)
    def dt1d(grid):
        n = grid.shape[1]
        out = np.empty_like(grid)
        for r in range(grid.shape[0]):
            row = grid[r]
            v = np.zeros(n, dtype=np.int32)
            z = np.zeros(n + 1, dtype=np.float64)
            k = 0
            v[0] = 0
            z[0] = -INF
            z[1] = INF
            for q in range(1, n):
                while True:
                    vk = v[k]
                    s = ((row[q] + q*q) - (row[vk] + vk*vk)) / (2.0 * (q - vk))
                    if s <= z[k]:
                        k -= 1
                    else:
                        break
                k += 1
                v[k] = q
                z[k] = s
                z[k+1] = INF
            k = 0
            for q in range(n):
                while z[k+1] < q:
                    k += 1
                d = q - v[k]
                out[r, q] = d*d + row[v[k]]
        return out
    d1 = dt1d(f)
    d2 = dt1d(d1.T).T
    return np.sqrt(np.maximum(0.0, d2))

def chroma_key_extract(path, mode="green"):
    """Extract crisp foreground RGBA from solid green (#00FF00) or magenta (#FF00FF) chroma background with despill."""
    im = Image.open(path).convert("RGB")
    arr = np.array(im, dtype=np.float32)
    r, g, b = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]

    if mode == "green":
        # Pure green screen has huge G - max(R, B)
        max_rb = np.maximum(r, b)
        excess = g - max_rb
        # Soft alpha ramp: excess >= 52 -> 0 (bg), excess <= 20 -> 1 (fg)
        alpha = np.clip((52.0 - excess) / 32.0, 0.0, 1.0)
        # Strong despill everywhere near green excess > 6
        spill = np.maximum(0.0, g - (max_rb + 4.0))
        g_clean = g - spill * 0.92
        arr[:, :, 1] = np.clip(g_clean, 0, 255)
    elif mode == "magenta":
        # Pure magenta screen has huge min(R, B) - G
        min_rb = np.minimum(r, b)
        excess = min_rb - g
        alpha = np.clip((52.0 - excess) / 32.0, 0.0, 1.0)
        # Despill magenta fringe on edges
        mask_spill = excess > 8.0
        avg_rb = 0.5 * (r + b)
        # Clamp excess magenta toward neutral
        excess_pos = np.maximum(0.0, excess - 4.0)
        arr[:, :, 0] = np.clip(r - excess_pos * 0.85, 0, 255)
        arr[:, :, 2] = np.clip(b - excess_pos * 0.85, 0, 255)
    else:
        raise ValueError(mode)

    # Erode 1px at full 1024px resolution to eliminate any JPEG chroma compression ring
    a_u8 = np.round(alpha * 255.0).astype(np.uint8)
    a_img = Image.fromarray(a_u8, "L").filter(ImageFilter.MinFilter(3))
    a_arr = np.array(a_img, dtype=np.uint8)
    a_arr[a_arr < 32] = 0

    out = np.zeros((arr.shape[0], arr.shape[1], 4), dtype=np.uint8)
    out[:, :, :3] = np.clip(np.round(arr), 0, 255).astype(np.uint8)
    out[:, :, 3] = a_arr
    rgba = Image.fromarray(out, "RGBA")

    # Tight crop to foreground bbox
    bbox = rgba.getbbox()
    if not bbox:
        raise RuntimeError(f"Empty foreground after keying: {path}")
    return rgba.crop(bbox)

def prepare_core(fg_rgba, max_dim):
    """Resize cropped foreground to target max_dim and place on a padded canvas ready for posing."""
    w, h = fg_rgba.size
    scale = max_dim / float(max(w, h))
    nw = max(16, int(round(w * scale)))
    nh = max(16, int(round(h * scale)))
    resized = fg_rgba.resize((nw, nh), Image.Resampling.LANCZOS)

    # Guard: ensure outer silhouette pixels aren't accidentally identical to PAPER_RGB (within tol 18),
    # otherwise paper-border-check would misclassify core ivory pixels as border!
    arr = np.array(resized, dtype=np.float32)
    a = arr[:, :, 3]
    pr, pg, pb = PAPER_RGB
    near_paper = (
        (a >= 100)
        & (np.abs(arr[:, :, 0] - pr) <= 18)
        & (np.abs(arr[:, :, 1] - pg) <= 18)
        & (np.abs(arr[:, :, 2] - pb) <= 18)
    )
    if near_paper.any():
        # Gently warm-darken those near-paper cream pixels by 10% so they remain crisp ivory but distinct from #f1e9d6
        arr[near_paper, 0] *= 0.89
        arr[near_paper, 1] *= 0.88
        arr[near_paper, 2] *= 0.86
        resized = Image.fromarray(np.clip(np.round(arr), 0, 255).astype(np.uint8), "RGBA")

    pad = BORDER_W + 10
    canvas = Image.new("RGBA", (nw + pad * 2, nh + pad * 2), (0, 0, 0, 0))
    canvas.paste(resized, (pad, pad), resized)
    return canvas

def add_paper_border(art_img, border_w=BORDER_W, paper_rgb=PAPER_RGB):
    """Composite crisp art over an exact uniform border_w off-white cut-paper border."""
    arr = np.array(art_img, dtype=np.uint8)
    alpha = arr[:, :, 3]
    core_mask = alpha >= 128
    if not core_mask.any():
        return art_img

    h, w = alpha.shape
    art_rgb = arr[:, :, :3].astype(np.float32)
    dist = exact_edt_2d(core_mask)

    # Opaque inside <= border_w, 1px smooth anti-alias at border_w..border_w+0.9
    border_a = np.clip((border_w + 0.55 - dist) / 0.85, 0.0, 1.0)
    out_a = np.round(border_a * 255.0).astype(np.uint8)
    out_a[out_a <= 8] = 0

    a_art = (alpha.astype(np.float32) / 255.0)[:, :, None]
    p_arr = np.array(paper_rgb, dtype=np.float32)[None, None, :]
    comp_rgb = art_rgb * a_art + p_arr * (1.0 - a_art)
    outside_art = dist > 1.2
    comp_rgb[outside_art] = p_arr

    out = np.zeros((h, w, 4), dtype=np.uint8)
    out[:, :, :3] = np.clip(np.round(comp_rgb), 0, 255).astype(np.uint8)
    out[:, :, 3] = out_a
    return Image.fromarray(out, "RGBA")

def crop_and_pad(img, pad=4):
    bbox = img.getbbox()
    if not bbox:
        return img
    x0, y0, x1, y1 = bbox
    w, h = x1 - x0, y1 - y0
    out = Image.new("RGBA", (w + pad * 2, h + pad * 2), (0, 0, 0, 0))
    out.paste(img.crop(bbox), (pad, pad))
    return out

def apply_pose(base_art, pose_name):
    """Apply crisp origami pose transform BEFORE applying the uniform 6px paper border."""
    w, h = base_art.size
    if pose_name == "idle":
        return base_art
    elif pose_name == "idle2":
        nw, nh = int(round(w * 0.97)), int(round(h * 1.03))
        s = base_art.resize((nw, nh), Image.Resampling.BICUBIC)
        out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        out.paste(s, ((w - nw) // 2, h - nh), s)
        return out
    elif pose_name == "move1":
        return base_art.rotate(6.5, resample=Image.Resampling.BICUBIC, center=(w / 2, h * 0.85))
    elif pose_name == "move2":
        return base_art.rotate(-6.5, resample=Image.Resampling.BICUBIC, center=(w / 2, h * 0.85))
    elif pose_name == "windup":
        nw, nh = int(round(w * 1.08)), int(round(h * 0.88))
        s = base_art.resize((nw, nh), Image.Resampling.BICUBIC)
        out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        out.paste(s, ((w - nw) // 2, h - nh), s)
        arr = np.array(out, dtype=np.float32)
        m = arr[:, :, 3] > 16
        arr[m, 0] = np.clip(arr[m, 0] * 1.10 + 10, 0, 255)
        arr[m, 1] = np.clip(arr[m, 1] * 1.04 + 5, 0, 255)
        return Image.fromarray(arr.astype(np.uint8), "RGBA")
    elif pose_name == "attack":
        nw, nh = int(round(w * 1.05)), int(round(h * 1.06))
        s = base_art.resize((nw, nh), Image.Resampling.BICUBIC).rotate(-8, resample=Image.Resampling.BICUBIC, center=(nw / 2, nh * 0.8))
        out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        out.paste(s, ((w - nw) // 2 + 2, h - nh), s)
        return out
    elif pose_name == "hurt":
        s = base_art.rotate(10, resample=Image.Resampling.BICUBIC, center=(w / 2, h * 0.8))
        arr = np.array(s, dtype=np.float32)
        m = arr[:, :, 3] > 16
        arr[m, 0] = arr[m, 0] * 0.55 + 241 * 0.45
        arr[m, 1] = arr[m, 1] * 0.55 + 227 * 0.45
        arr[m, 2] = arr[m, 2] * 0.55 + 196 * 0.45
        return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA")
    elif pose_name.startswith("dead"):
        step = int(pose_name[-1])
        sy = max(0.28, 1.0 - step * 0.16)
        sx = 1.0 + step * 0.05
        nw, nh = int(round(w * sx)), int(round(h * sy))
        s = base_art.resize((nw, nh), Image.Resampling.BICUBIC)
        out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        out.paste(s, ((w - nw) // 2, h - nh), s)
        arr = np.array(out, dtype=np.uint8)
        if step >= 2:
            yy, xx = np.mgrid[0:h, 0:w]
            cut = int(h * (0.18 * (step - 1)))
            flake = ((xx // 7 + yy // 7 * 3) % 5) < (step - 1)
            erase = (yy < cut + 20) & flake
            if step == 5:
                erase = erase | (((xx // 5 + yy // 5 * 5) % 3) != 0)
            arr[erase, 3] = 0
        return Image.fromarray(arr, "RGBA")
    return base_art

def main():
    with open(MANIFEST_PATH, "r", encoding="utf-8") as f:
        manifest = json.load(f)

    for eid, zh_name, accent, display_h, hitbox, chroma_mode, max_dim in ENEMIES:
        raw_path = os.path.join(RAW_DIR, f"{eid}.jpg")
        fg = chroma_key_extract(raw_path, mode=chroma_mode)
        raw_core = prepare_core(fg, max_dim=max_dim)

        idle_img = crop_and_pad(add_paper_border(raw_core), pad=4)
        tw, th = idle_img.size
        arr = np.array(idle_img)
        ys, xs = np.where(arr[:, :, 3] > 127)
        px = round(float(xs.mean()), 2)
        py = round(float(ys.max()) - 2.0, 2)

        pose_files = {}
        for p in POSES:
            fname = f"{eid}.png" if p == "idle" else f"{eid}-{p}.png"
            fpath = os.path.join(OUT_DIR, fname)
            if p == "idle":
                im = idle_img
            else:
                posed_core = apply_pose(raw_core, p)
                max_cw, max_ch = tw - (BORDER_W + 3) * 2, th - (BORDER_W + 3) * 2
                pb = posed_core.getbbox()
                canvas = Image.new("RGBA", (tw, th), (0, 0, 0, 0))
                if pb:
                    core_crop = posed_core.crop(pb)
                    cw, ch = core_crop.size
                    sc = min(1.0, max_cw / max(1, cw), max_ch / max(1, ch))
                    if sc < 1.0:
                        core_crop = core_crop.resize((max(1, int(cw * sc)), max(1, int(ch * sc))), Image.Resampling.LANCZOS)
                        cw, ch = core_crop.size
                    ox = (tw - cw) // 2
                    oy = max(BORDER_W + 2, th - ch - BORDER_W - 3)
                    canvas.paste(core_crop, (ox, oy))
                im = add_paper_border(canvas)
            im.save(fpath, "PNG")
            pose_files[p] = f"art/enemies/{fname}"

        ent = manifest["entities"][f"enemy:{eid}"]
        ent["texture"] = [tw, th]
        ent["anchor"] = [px, py]
        ent["billboard"]["pivot"] = [px, py]
        ent["layers"][0]["pivot"] = [px, py]
        ent["poses"] = pose_files
        ent["src"] = "scripts/process-gen2-origami.py (Gen-1 matched 3D origami papercraft)"
        ent["paperBorder"] = {"color": list(PAPER_RGB), "widthPx": BORDER_W}
        print(f"Processed enemy:{eid} ({zh_name}) {tw}x{th} anchor=({px},{py})")

    with open(MANIFEST_PATH, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    print("Updated manifest.json for all 16 Gen-2 enemies.")

if __name__ == "__main__":
    main()
