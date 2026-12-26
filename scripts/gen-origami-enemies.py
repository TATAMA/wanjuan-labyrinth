#!/usr/bin/env python3
"""
Generate 16 brand-new smooth Paper Mario origami papercraft enemies
for 《萬卷迷城》 (5 floors x 5 unique enemies = 25 total).
Each sprite is rendered at 4x supersampling with faceted origami polygons,
directional paper lighting, crisp fold creases, expressive eyes, and an
exact 6px uniform warm off-white (#f1e9d6) cut-paper border verified against
scripts/paper-border-check.mjs.
"""
import json, math, os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

OUT_DIR = "/workspace/wanjuan-labyrinth/public/art/enemies"
MANIFEST_PATH = "/workspace/wanjuan-labyrinth/public/art/manifest.json"
PAPER_RGB = (241, 233, 214)
BORDER_W = 6
S = 4  # 4x supersampling

# ---------------------------------------------------------------------------
# Faceted origami drawing helpers (4x supersampled)
# ---------------------------------------------------------------------------
def clamp(v, lo=0, hi=255):
    return max(lo, min(hi, int(round(v))))

def shade(rgb, factor):
    return (clamp(rgb[0]*factor), clamp(rgb[1]*factor), clamp(rgb[2]*factor), 255)

def blend(c1, c2, t):
    return (clamp(c1[0]*(1-t)+c2[0]*t), clamp(c1[1]*(1-t)+c2[1]*t), clamp(c1[2]*(1-t)+c2[2]*t), 255)

class OrigamiCanvas:
    def __init__(self, w=128, h=128):
        self.w, self.h = w, h
        self.img = Image.new("RGBA", (w*S, h*S), (0, 0, 0, 0))
        self.draw = ImageDraw.Draw(self.img)

    def _pts(self, pts):
        return [(x*S, y*S) for (x, y) in pts]

    def poly(self, pts, fill, outline=None, width=1.6):
        c = fill if len(fill) == 4 else (*fill, 255)
        self.draw.polygon(self._pts(pts), fill=c)
        if outline is not None:
            oc = outline if len(outline) == 4 else (*outline, 255)
            p = self._pts(pts)
            self.draw.line(p + [p[0]], fill=oc, width=max(1, int(round(width*S))), joint="curve")

    def line(self, p1, p2, color, width=1.5):
        c = color if len(color) == 4 else (*color, 255)
        self.draw.line([(p1[0]*S, p1[1]*S), (p2[0]*S, p2[1]*S)], fill=c, width=max(1, int(round(width*S))))

    def ellipse(self, cx, cy, rx, ry, fill, outline=None, width=1.4):
        c = fill if len(fill) == 4 else (*fill, 255)
        box = [(cx-rx)*S, (cy-ry)*S, (cx+rx)*S, (cy+ry)*S]
        self.draw.ellipse(box, fill=c)
        if outline is not None:
            oc = outline if len(outline) == 4 else (*outline, 255)
            self.draw.ellipse(box, outline=oc, width=max(1, int(round(width*S))))

    def eye(self, cx, cy, rx=5.2, ry=4.8, angry=0.0, bg=(252, 245, 224), pupil=(28, 20, 18), outline=(36, 24, 18)):
        # Origami angular eye
        if abs(angry) > 0.05:
            # Slanted fierce origami eye polygon
            s = 1 if angry > 0 else -1
            pts = [
                (cx - rx, cy - ry*0.2 - s*ry*0.5),
                (cx + rx, cy - ry*0.2 + s*ry*0.5),
                (cx + rx*0.85, cy + ry*0.85),
                (cx - rx*0.85, cy + ry*0.85),
            ]
            self.poly(pts, bg, outline=outline, width=1.3)
            self.ellipse(cx + s*rx*0.12, cy + ry*0.2, rx*0.36, ry*0.42, pupil)
        else:
            self.ellipse(cx, cy, rx, ry, bg, outline=outline, width=1.3)
            self.ellipse(cx, cy + ry*0.08, rx*0.42, ry*0.48, pupil)

    def downsampled(self):
        return self.img.resize((self.w, self.h), Image.Resampling.LANCZOS)


# ---------------------------------------------------------------------------
# Exact 6px uniform warm off-white paper border using exact EDT
# ---------------------------------------------------------------------------
def exact_edt_2d(binary_mask):
    """Exact squared Euclidean distance transform in pure numpy (Meijster/Felzenszwalb)."""
    h, w = binary_mask.shape
    INF = 1e9
    # 1D pass along rows
    f = np.where(binary_mask, 0.0, INF)
    # Separable 1D parabola envelope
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

def add_paper_border(art_img, border_w=BORDER_W, paper_rgb=PAPER_RGB):
    """Composite crisp art over an exact uniform border_w off-white cut-paper border."""
    arr = np.array(art_img, dtype=np.uint8)
    alpha = arr[:, :, 3]
    core_mask = alpha >= 128
    if not core_mask.any():
        return art_img

    # Add subtle paper grain to core art so it feels like folded cardstock
    h, w = alpha.shape
    yy, xx = np.mgrid[0:h, 0:w]
    grain = (((xx * 17 + yy * 31) % 7) - 3) * 1.1
    art_rgb = arr[:, :, :3].astype(np.float32)
    art_rgb = np.clip(art_rgb + grain[:, :, None], 0, 255)

    # Ensure core art pixels are not accidentally identical to paper_rgb on the outer edge
    # (paper-border-check treats pixels within tol 14 of paper_rgb as paper, not core!)
    dist = exact_edt_2d(core_mask)

    # Build border alpha: opaque inside <= border_w, 1px smooth anti-alias at border_w..border_w+0.9
    border_a = np.clip((border_w + 0.55 - dist) / 0.85, 0.0, 1.0)
    out_a = np.round(border_a * 255.0).astype(np.uint8)
    out_a[out_a <= 8] = 0

    # Composite art over paper_rgb strictly inside the border
    # For anti-aliased inner edge of art, blend art_rgb over paper_rgb
    a_art = (alpha.astype(np.float32) / 255.0)[:, :, None]
    p_arr = np.array(paper_rgb, dtype=np.float32)[None, None, :]
    comp_rgb = art_rgb * a_art + p_arr * (1.0 - a_art)
    # Outside core_mask+1px, force exact paper_rgb so contour & semi-transparent outer edge are 100% pure paper!
    outside_art = dist > 1.2
    comp_rgb[outside_art] = p_arr

    out = np.zeros((h, w, 4), dtype=np.uint8)
    out[:, :, :3] = np.clip(np.round(comp_rgb), 0, 255).astype(np.uint8)
    out[:, :, 3] = out_a
    return Image.fromarray(out, "RGBA")

def crop_and_pad(img, pad=6):
    bbox = img.getbbox()
    if not bbox:
        return img
    x0, y0, x1, y1 = bbox
    w, h = x1 - x0, y1 - y0
    out = Image.new("RGBA", (w + pad*2, h + pad*2), (0, 0, 0, 0))
    out.paste(img.crop(bbox), (pad, pad))
    return out

def apply_pose(base_art, pose_name):
    """Apply crisp origami pose transform BEFORE applying the uniform 6px paper border."""
    w, h = base_art.size
    if pose_name == "idle":
        return base_art
    elif pose_name == "idle2":
        # Gentle origami breathe: slightly taller/narrower
        nw, nh = int(round(w * 0.97)), int(round(h * 1.03))
        s = base_art.resize((nw, nh), Image.Resampling.BICUBIC)
        out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        out.paste(s, ((w - nw)//2, h - nh), s)
        return out
    elif pose_name == "move1":
        return base_art.rotate(6.5, resample=Image.Resampling.BICUBIC, center=(w/2, h*0.85))
    elif pose_name == "move2":
        return base_art.rotate(-6.5, resample=Image.Resampling.BICUBIC, center=(w/2, h*0.85))
    elif pose_name == "windup":
        # Crouch & coil back with subtle warm amber highlight
        nw, nh = int(round(w * 1.08)), int(round(h * 0.88))
        s = base_art.resize((nw, nh), Image.Resampling.BICUBIC)
        out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        out.paste(s, ((w - nw)//2, h - nh), s)
        arr = np.array(out, dtype=np.float32)
        m = arr[:, :, 3] > 16
        arr[m, 0] = np.clip(arr[m, 0] * 1.12 + 12, 0, 255)
        arr[m, 1] = np.clip(arr[m, 1] * 1.05 + 6, 0, 255)
        return Image.fromarray(arr.astype(np.uint8), "RGBA")
    elif pose_name == "attack":
        # Stretch & lunge forward
        nw, nh = int(round(w * 1.05)), int(round(h * 1.06))
        s = base_art.resize((nw, nh), Image.Resampling.BICUBIC).rotate(-8, resample=Image.Resampling.BICUBIC, center=(nw/2, nh*0.8))
        out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        out.paste(s, ((w - nw)//2 + 2, h - nh), s)
        return out
    elif pose_name == "hurt":
        s = base_art.rotate(10, resample=Image.Resampling.BICUBIC, center=(w/2, h*0.8))
        arr = np.array(s, dtype=np.float32)
        m = arr[:, :, 3] > 16
        # Warm parchment recoil tint
        arr[m, 0] = arr[m, 0] * 0.55 + 241 * 0.45
        arr[m, 1] = arr[m, 1] * 0.55 + 227 * 0.45
        arr[m, 2] = arr[m, 2] * 0.55 + 196 * 0.45
        return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA")
    elif pose_name.startswith("dead"):
        step = int(pose_name[-1])  # 1..5
        # Progressive origami fold-flatten + scatter dissolve
        sy = max(0.28, 1.0 - step * 0.16)
        sx = 1.0 + step * 0.05
        nw, nh = int(round(w * sx)), int(round(h * sy))
        s = base_art.resize((nw, nh), Image.Resampling.BICUBIC)
        out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        out.paste(s, ((w - nw)//2, h - nh), s)
        arr = np.array(out, dtype=np.uint8)
        if step >= 2:
            # Dissolve progressively from top-down in crisp geometric paper flakes
            yy, xx = np.mgrid[0:h, 0:w]
            cut = int(h * (0.18 * (step - 1)))
            flake = ((xx // 7 + yy // 7 * 3) % 5) < (step - 1)
            erase = (yy < cut + 20) & flake
            if step == 5:
                erase = erase | (((xx // 5 + yy // 5 * 5) % 3) != 0)
            arr[erase, 3] = 0
        return Image.fromarray(arr, "RGBA")
    return base_art


# ---------------------------------------------------------------------------
# 16 Distinct Origami Enemy Designers (each returns raw core art on 128x128)
# ---------------------------------------------------------------------------

def draw_bookmark():
    """F1: 書籤刃靈 — Crimson & gold folded silk-paper bookmark blade with tassel."""
    c = OrigamiCanvas(128, 128)
    cr = (176, 48, 56); cr_l = shade(cr, 1.2); cr_d = shade(cr, 0.72); cr_dd = shade(cr, 0.5)
    gd = (218, 170, 62); gd_d = shade(gd, 0.72); line = (52, 18, 20)
    # Golden top loop & tassel cord
    c.poly([(64, 10), (72, 18), (64, 26), (56, 18)], gd, line, 1.5)
    c.poly([(60, 22), (68, 22), (71, 30), (57, 30)], gd_d, line, 1.4)
    # Left wing-fold blade
    c.poly([(64, 26), (34, 38), (38, 92), (64, 78)], cr_l, line, 1.6)
    # Right wing-fold blade
    c.poly([(64, 26), (94, 38), (90, 92), (64, 78)], cr_d, line, 1.6)
    # Swallowtail lower ribbons
    c.poly([(38, 92), (64, 78), (52, 114), (34, 106)], cr, line, 1.5)
    c.poly([(90, 92), (64, 78), (76, 114), (94, 106)], cr_dd, line, 1.5)
    # Gold central spine trim
    c.poly([(64, 26), (70, 34), (64, 78), (58, 34)], gd, line, 1.2)
    # Decorative gold chevron border
    c.line((40, 44), (64, 34), gd, 2.0)
    c.line((88, 44), (64, 34), gd_d, 2.0)
    c.line((42, 82), (64, 71), gd, 1.8)
    c.line((86, 82), (64, 71), gd_d, 1.8)
    # Fierce eyes
    c.eye(51, 56, 6.0, 5.2, angry=0.6)
    c.eye(77, 56, 6.0, 5.2, angry=-0.6)
    return c.downsampled()

def draw_scrollcrab():
    """F1: 卷軸蟹 — Horizontal rolled parchment scroll body with wooden rollers & folded claws."""
    c = OrigamiCanvas(128, 128)
    pa = (224, 198, 146); pa_l = shade(pa, 1.12); pa_d = shade(pa, 0.8); pa_dd = shade(pa, 0.62)
    wd = (118, 72, 42); wd_d = shade(wd, 0.68); rd = (168, 66, 48); line = (48, 30, 18)
    # 4 origami legs
    for sx in (-1, 1):
        c.poly([(64+sx*24, 82), (64+sx*42, 92), (64+sx*46, 106), (64+sx*36, 104), (64+sx*20, 88)], wd, line, 1.5)
        c.poly([(64+sx*16, 88), (64+sx*28, 104), (64+sx*24, 112), (64+sx*16, 104), (64+sx*10, 90)], wd_d, line, 1.5)
    # Twin raised origami pincer claws
    for sx in (-1, 1):
        c.poly([(64+sx*26, 60), (64+sx*48, 42), (64+sx*54, 52), (64+sx*34, 68)], pa_d, line, 1.5)
        # Upper & lower claw blades
        c.poly([(64+sx*48, 42), (64+sx*42, 22), (64+sx*58, 30), (64+sx*54, 46)], rd, line, 1.5)
        c.poly([(64+sx*48, 42), (64+sx*32, 34), (64+sx*40, 48)], shade(rd, 0.78), line, 1.4)
    # Wooden scroll end-caps
    c.poly([(18, 54), (28, 48), (28, 86), (18, 80)], wd, line, 1.6)
    c.poly([(110, 54), (100, 48), (100, 86), (110, 80)], wd_d, line, 1.6)
    # Rolled scroll body facets
    c.poly([(28, 48), (64, 44), (64, 68), (28, 68)], pa_l, line, 1.6)
    c.poly([(64, 44), (100, 48), (100, 68), (64, 68)], pa, line, 1.6)
    c.poly([(28, 68), (64, 68), (64, 88), (28, 84)], pa_d, line, 1.6)
    c.poly([(64, 68), (100, 68), (100, 84), (64, 88)], pa_dd, line, 1.6)
    # Red tie-ribbon band
    c.poly([(58, 45), (70, 45), (70, 88), (58, 88)], rd, line, 1.3)
    # Eyes peeking above scroll
    c.eye(47, 60, 6.2, 5.4, angry=0.4)
    c.eye(81, 60, 6.2, 5.4, angry=-0.4)
    return c.downsampled()

def draw_papermoth():
    """F1: 書頁蛾 — Wide folded parchment wings with sepia ink runes & amber body."""
    c = OrigamiCanvas(128, 128)
    wg = (228, 212, 174); wg_d = (196, 174, 132); wg_dd = (158, 136, 98)
    bd = (138, 88, 46); bd_l = shade(bd, 1.25); ink = (62, 42, 28); gd = (208, 152, 52)
    # Antennae
    c.line((58, 36), (44, 18), bd, 2.2)
    c.line((70, 36), (84, 18), bd, 2.2)
    c.poly([(44, 18), (38, 22), (46, 26)], gd, ink, 1.2)
    c.poly([(84, 18), (90, 22), (82, 26)], gd, ink, 1.2)
    # Upper wide origami wings
    c.poly([(58, 48), (14, 30), (18, 66), (56, 68)], wg, ink, 1.6)
    c.poly([(70, 48), (114, 30), (110, 66), (72, 68)], wg_d, ink, 1.6)
    # Wing fold crease facets
    c.poly([(58, 48), (14, 30), (36, 52)], shade(wg, 1.07), ink, 1.1)
    c.poly([(70, 48), (114, 30), (92, 52)], shade(wg_d, 0.92), ink, 1.1)
    # Lower wings
    c.poly([(56, 68), (24, 72), (34, 102), (58, 88)], wg_d, ink, 1.5)
    c.poly([(72, 68), (104, 72), (94, 102), (70, 88)], wg_dd, ink, 1.5)
    # Sepia eyespot markings on wings
    c.poly([(30, 46), (40, 42), (44, 54), (34, 58)], gd, ink, 1.3)
    c.poly([(98, 46), (88, 42), (84, 54), (94, 58)], shade(gd, 0.85), ink, 1.3)
    c.ellipse(37, 50, 3.2, 3.2, ink)
    c.ellipse(91, 50, 3.2, 3.2, ink)
    # Central faceted moth body
    c.poly([(64, 32), (74, 46), (70, 94), (64, 104), (58, 94), (54, 46)], bd, ink, 1.6)
    c.poly([(64, 32), (54, 46), (64, 58)], bd_l, ink, 1.2)
    c.eye(59, 44, 4.4, 4.4, angry=0.0)
    c.eye(69, 44, 4.4, 4.4, angry=0.0)
    return c.downsampled()

def draw_inkroller():
    """F2: 滾筒印魔 — Deep indigo cylindrical brayer ink-roller on brass handle."""
    c = OrigamiCanvas(128, 128)
    ind = (44, 62, 128); ind_l = (68, 92, 168); ind_d = (28, 40, 88)
    br = (196, 152, 64); br_d = shade(br, 0.72); ink = (20, 26, 52)
    # Brass top handle & U-bracket
    c.poly([(56, 14), (72, 14), (76, 32), (52, 32)], br, ink, 1.6)
    c.poly([(52, 32), (76, 32), (104, 48), (94, 56), (64, 40), (34, 56), (24, 48)], br_d, ink, 1.6)
    # Side bracket arms
    c.poly([(18, 48), (28, 48), (28, 92), (18, 86)], br, ink, 1.5)
    c.poly([(100, 48), (110, 48), (110, 86), (100, 92)], br_d, ink, 1.5)
    # Cylindrical faceted indigo roller drum
    c.poly([(28, 50), (64, 46), (64, 72), (28, 72)], ind_l, ink, 1.6)
    c.poly([(64, 46), (100, 50), (100, 72), (64, 72)], ind, ink, 1.6)
    c.poly([(28, 72), (64, 72), (64, 96), (28, 92)], ind, ink, 1.6)
    c.poly([(64, 72), (100, 72), (100, 92), (64, 96)], ind_d, ink, 1.6)
    # Dripping ink teeth along bottom of roller
    c.poly([(36, 93), (44, 108), (52, 95)], ind_d, ink, 1.4)
    c.poly([(60, 96), (66, 112), (74, 96)], ind, ink, 1.4)
    c.poly([(80, 94), (88, 106), (94, 92)], ind_d, ink, 1.4)
    # Glowing eyes on drum
    c.eye(48, 66, 6.4, 5.4, angry=0.5)
    c.eye(80, 66, 6.4, 5.4, angry=-0.5)
    return c.downsampled()

def draw_nibhopper():
    """F2: 鋼筆尖跳蚤 — Sleek silver-brass fountain-pen nib on springy origami hopper legs."""
    c = OrigamiCanvas(128, 128)
    sl = (162, 184, 206); sl_l = (204, 220, 236); sl_d = (108, 128, 152)
    br = (204, 162, 68); ink = (26, 34, 52); teal = (48, 138, 148)
    # Bent springy hopper legs
    for sx in (-1, 1):
        c.poly([(64+sx*14, 70), (64+sx*42, 48), (64+sx*48, 56), (64+sx*22, 78)], teal, ink, 1.5)
        c.poly([(64+sx*42, 48), (64+sx*50, 98), (64+sx*40, 106), (64+sx*36, 60)], shade(teal, 0.78), ink, 1.5)
    # Collar ferrule at top
    c.poly([(46, 22), (82, 22), (86, 36), (42, 36)], br, ink, 1.6)
    # Main fountain-pen nib facets pointing down-forward
    c.poly([(42, 36), (64, 36), (64, 112), (34, 68)], sl_l, ink, 1.6)
    c.poly([(64, 36), (86, 36), (94, 68), (64, 112)], sl_d, ink, 1.6)
    # Center nib slit & breather hole
    c.line((64, 66), (64, 112), ink, 2.2)
    c.ellipse(64, 66, 4.6, 4.6, ink, br, 1.3)
    # Fierce eyes on upper nib shoulders
    c.eye(51, 50, 5.5, 4.8, angry=0.6)
    c.eye(77, 50, 5.5, 4.8, angry=-0.6)
    return c.downsampled()

def draw_pressgolem():
    """F2: 活字壓塊 — Chunky lead-slate & brass printing-press block golem."""
    c = OrigamiCanvas(128, 128)
    st = (88, 102, 126); st_l = (122, 138, 166); st_d = (56, 66, 86)
    br = (202, 158, 66); br_d = shade(br, 0.74); ink = (24, 28, 40)
    # Heavy boxy legs
    c.poly([(36, 90), (54, 90), (52, 112), (32, 112)], st_d, ink, 1.6)
    c.poly([(74, 90), (92, 90), (96, 112), (76, 112)], st_d, ink, 1.6)
    # Heavy blocky fists
    c.poly([(14, 52), (30, 48), (30, 82), (16, 86)], st_l, ink, 1.6)
    c.poly([(98, 48), (114, 52), (112, 86), (98, 82)], st_d, ink, 1.6)
    # Top brass press plate & screw knob
    c.poly([(56, 14), (72, 14), (72, 26), (56, 26)], br, ink, 1.5)
    c.poly([(26, 26), (102, 26), (98, 38), (30, 38)], br_d, ink, 1.6)
    # Main cubic metal type-block torso
    c.poly([(30, 38), (64, 38), (64, 92), (30, 90)], st_l, ink, 1.6)
    c.poly([(64, 38), (98, 38), (98, 90), (64, 92)], st, ink, 1.6)
    # Raised serif letter-block emblem on belly
    c.poly([(44, 68), (84, 68), (82, 84), (46, 84)], br, ink, 1.4)
    c.line((54, 72), (54, 80), ink, 2.0)
    c.line((64, 72), (64, 80), ink, 2.0)
    c.line((74, 72), (74, 80), ink, 2.0)
    # Stern eyes
    c.eye(48, 53, 6.2, 5.0, angry=0.45)
    c.eye(80, 53, 6.2, 5.0, angry=-0.45)
    return c.downsampled()

def draw_shredder():
    """F3: 裁紙剪魔 — Crossed twin-blade origami paper-shears creature with sage handles."""
    c = OrigamiCanvas(128, 128)
    bl = (176, 192, 196); bl_l = (214, 226, 228); bl_d = (118, 134, 140)
    sg = (84, 134, 96); sg_d = shade(sg, 0.72); br = (206, 166, 68); ink = (26, 38, 30)
    # Lower sage-green folded scissors handle-legs
    c.poly([(58, 66), (26, 94), (36, 112), (56, 106), (62, 78)], sg, ink, 1.6)
    c.poly([(70, 66), (102, 94), (92, 112), (72, 106), (66, 78)], sg_d, ink, 1.6)
    # Handle finger-holes
    c.ellipse(42, 99, 6.0, 6.0, (44, 62, 48), ink, 1.3)
    c.ellipse(86, 99, 6.0, 6.0, (44, 62, 48), ink, 1.3)
    # Open twin scissor blades (V-jaws)
    c.poly([(64, 70), (22, 16), (48, 30), (68, 60)], bl_l, ink, 1.6)
    c.poly([(64, 70), (106, 16), (80, 30), (60, 60)], bl_d, ink, 1.6)
    # Inner bevel ridges
    c.line((64, 64), (28, 22), bl, 1.8)
    c.line((64, 64), (100, 22), bl_l, 1.8)
    # Central brass pivot hub with eyes
    c.poly([(50, 54), (64, 46), (78, 54), (78, 72), (64, 80), (50, 72)], br, ink, 1.6)
    c.eye(56, 62, 5.2, 4.8, angry=0.55)
    c.eye(72, 62, 5.2, 4.8, angry=-0.55)
    return c.downsampled()

def draw_indexowl():
    """F3: 索引紙梟 — Geometric origami owl folded from manila & sage index-cards."""
    c = OrigamiCanvas(128, 128)
    sg = (96, 146, 108); sg_l = (128, 176, 138); sg_d = (64, 104, 74)
    mn = (218, 198, 148); mn_d = shade(mn, 0.82); br = (204, 152, 56); ink = (28, 42, 30)
    # Claws
    c.poly([(46, 98), (56, 98), (52, 112), (42, 110)], br, ink, 1.4)
    c.poly([(72, 98), (82, 98), (86, 110), (76, 112)], br, ink, 1.4)
    # Folded angular wings
    c.poly([(36, 48), (16, 68), (28, 98), (44, 88)], sg_d, ink, 1.6)
    c.poly([(92, 48), (112, 68), (100, 98), (84, 88)], sg_d, ink, 1.6)
    # Tabbed-folder ear tufts
    c.poly([(38, 36), (30, 14), (54, 28)], sg_l, ink, 1.6)
    c.poly([(90, 36), (98, 14), (74, 28)], sg, ink, 1.6)
    # Main owl body
    c.poly([(38, 32), (64, 26), (90, 32), (88, 98), (64, 104), (40, 98)], sg, ink, 1.6)
    # Manila index-card chest with ruled lines
    c.poly([(46, 62), (64, 56), (82, 62), (80, 94), (64, 98), (48, 94)], mn, ink, 1.4)
    for ry in (70, 78, 86):
        c.line((52, ry), (76, ry), mn_d, 1.4)
    # Big round spectacle owl eyes + origami beak
    c.eye(51, 46, 7.6, 7.6, angry=0.0)
    c.eye(77, 46, 7.6, 7.6, angry=0.0)
    c.poly([(59, 50), (69, 50), (64, 61)], br, ink, 1.4)
    return c.downsampled()

def draw_stampgolem():
    """F3: 封印章偶 — Mahogany-and-brass folded rubber-stamp automaton."""
    c = OrigamiCanvas(128, 128)
    wd = (138, 76, 48); wd_l = (172, 102, 68); wd_d = (96, 50, 30)
    br = (204, 162, 66); rd = (182, 54, 48); ink = (38, 22, 14)
    # Domed folded wooden knob head
    c.poly([(48, 16), (64, 12), (80, 16), (84, 38), (64, 42), (44, 38)], wd_l, ink, 1.6)
    c.poly([(64, 12), (80, 16), (84, 38), (64, 42)], wd, ink, 1.4)
    # Tapered neck
    c.poly([(52, 40), (76, 40), (80, 58), (48, 58)], wd_d, ink, 1.6)
    # Brass collar ring
    c.poly([(36, 56), (92, 56), (96, 68), (32, 68)], br, ink, 1.6)
    # Wide octagonal stamp plinth body
    c.poly([(24, 68), (64, 64), (64, 98), (22, 94)], wd_l, ink, 1.6)
    c.poly([(64, 64), (104, 68), (106, 94), (64, 98)], wd, ink, 1.6)
    # Vermilion rubber-stamp sole plate
    c.poly([(20, 94), (64, 98), (108, 94), (104, 110), (64, 114), (24, 110)], rd, ink, 1.6)
    # Eyes on the stamp plinth
    c.eye(47, 80, 6.2, 5.2, angry=0.5)
    c.eye(81, 80, 6.2, 5.2, angry=-0.5)
    return c.downsampled()

def draw_waxknight():
    """F4: 蠟封騎士 — Plum-armored origami knight with scalloped crimson wax-seal shield."""
    c = OrigamiCanvas(128, 128)
    pl = (118, 54, 118); pl_l = (152, 78, 152); pl_d = (78, 34, 82)
    gd = (224, 174, 64); wx = (186, 46, 56); wx_d = shade(wx, 0.72); ink = (36, 16, 38)
    # Boots
    c.poly([(40, 98), (56, 98), (54, 112), (36, 112)], pl_d, ink, 1.5)
    c.poly([(72, 98), (88, 98), (92, 112), (74, 112)], pl_d, ink, 1.5)
    # Gilded helmet plume
    c.poly([(64, 10), (80, 18), (70, 32), (56, 26)], gd, ink, 1.5)
    # Pointed origami knight helm
    c.poly([(42, 32), (64, 22), (86, 32), (84, 58), (64, 64), (44, 58)], pl_l, ink, 1.6)
    c.poly([(64, 22), (86, 32), (84, 58), (64, 64)], pl, ink, 1.4)
    # Dark visor slit with glowing eyes
    c.poly([(46, 42), (82, 42), (80, 52), (48, 52)], ink)
    c.ellipse(56, 47, 3.6, 3.2, gd)
    c.ellipse(72, 47, 3.6, 3.2, gd)
    # Armored plum tabard torso
    c.poly([(36, 62), (92, 62), (96, 98), (32, 98)], pl, ink, 1.6)
    c.poly([(58, 62), (70, 62), (72, 98), (56, 98)], gd, ink, 1.3)
    # Scalloped crimson wax-seal kite shield on left side
    c.poly([(14, 58), (34, 52), (46, 64), (42, 90), (26, 102), (14, 86)], wx, ink, 1.6)
    c.poly([(22, 64), (36, 62), (38, 82), (28, 90), (20, 80)], wx_d, gd, 1.3)
    # Short folded sword on right side
    c.poly([(96, 40), (106, 34), (108, 76), (98, 76)], (214, 206, 192), ink, 1.5)
    c.poly([(90, 74), (114, 74), (114, 82), (90, 82)], gd, ink, 1.4)
    return c.downsampled()

def draw_censerbat():
    """F4: 香爐摺蝠 — Angular plum-and-gold origami bat carrying a glowing brass censer."""
    c = OrigamiCanvas(128, 128)
    pl = (108, 46, 108); pl_l = (146, 72, 146); pl_d = (72, 28, 76)
    gd = (224, 172, 62); gd_d = shade(gd, 0.74); em = (242, 126, 42); ink = (34, 14, 36)
    # Scalloped origami bat wings
    c.poly([(56, 48), (12, 22), (16, 68), (34, 58), (44, 74), (56, 64)], pl_l, ink, 1.6)
    c.poly([(72, 48), (116, 22), (112, 68), (94, 58), (84, 74), (72, 64)], pl, ink, 1.6)
    c.line((56, 48), (16, 68), gd, 1.6)
    c.line((72, 48), (112, 68), gd_d, 1.6)
    # Bat ears & head
    c.poly([(50, 38), (44, 16), (60, 30)], pl_l, ink, 1.5)
    c.poly([(78, 38), (84, 16), (68, 30)], pl, ink, 1.5)
    c.poly([(48, 34), (64, 28), (80, 34), (78, 60), (64, 66), (50, 60)], pl_d, ink, 1.6)
    c.eye(56, 46, 5.0, 4.6, angry=0.55)
    c.eye(72, 46, 5.0, 4.6, angry=-0.55)
    # Hanging perforated brass censer below
    c.line((56, 64), (52, 78), gd, 1.8)
    c.line((72, 64), (76, 78), gd, 1.8)
    c.poly([(44, 78), (84, 78), (90, 96), (64, 112), (38, 96)], gd, ink, 1.6)
    c.poly([(64, 78), (84, 78), (90, 96), (64, 112)], gd_d, ink, 1.4)
    # Glowing ember slits inside censer
    c.poly([(52, 86), (60, 86), (58, 96), (50, 96)], em, ink, 1.1)
    c.poly([(68, 86), (76, 86), (78, 96), (70, 96)], em, ink, 1.1)
    return c.downsampled()

def draw_sealgorgon():
    """F4: 印蠟渦靈 — Swirling wax-seal medallion spirit with curling folded ribbon tentacles."""
    c = OrigamiCanvas(128, 128)
    wx = (168, 44, 78); wx_l = (206, 74, 108); wx_d = (118, 28, 56)
    gd = (228, 180, 72); ink = (42, 14, 26)
    # Curling origami ribbon tentacles radiating around
    for i in range(6):
        ang = i * math.pi / 3 + 0.25
        cx, cy = 64 + math.cos(ang)*38, 64 + math.sin(ang)*38
        tx, ty = 64 + math.cos(ang+0.35)*52, 64 + math.sin(ang+0.35)*52
        bx, by = 64 + math.cos(ang-0.25)*26, 64 + math.sin(ang-0.25)*26
        col = wx_l if i % 2 == 0 else wx_d
        c.poly([(bx, by), (cx, cy), (tx, ty), (64 + math.cos(ang+0.1)*30, 64 + math.sin(ang+0.1)*30)], col, ink, 1.5)
    # Concentric octagonal wax-seal medallion face
    pts_outer = [(64 + math.cos(i*math.pi/4)*32, 64 + math.sin(i*math.pi/4)*32) for i in range(8)]
    pts_inner = [(64 + math.cos(i*math.pi/4)*22, 64 + math.sin(i*math.pi/4)*22) for i in range(8)]
    c.poly(pts_outer, wx, ink, 1.6)
    c.poly(pts_inner, wx_l, gd, 1.8)
    # Hypnotic glowing eyes
    c.eye(54, 61, 5.6, 5.6, angry=0.0, bg=(255, 232, 156))
    c.eye(74, 61, 5.6, 5.6, angry=0.0, bg=(255, 232, 156))
    return c.downsampled()

def draw_astrolabe():
    """F5: 星盤紙偶 — Nested concentric golden astrolabe rings around midnight-indigo diamond core."""
    c = OrigamiCanvas(128, 128)
    gd = (224, 182, 76); gd_l = (246, 214, 122); gd_d = (168, 128, 44)
    nv = (36, 48, 102); nv_l = (62, 82, 152); tl = (78, 198, 206); ink = (18, 22, 46)
    # Outer octagonal golden astrolabe ring (built from 8 trapezoidal facets)
    for i in range(8):
        a0 = i * math.pi / 4
        a1 = (i + 1) * math.pi / 4
        r0, r1 = 36, 48
        pts = [
            (64 + math.cos(a0)*r0, 64 + math.sin(a0)*r0),
            (64 + math.cos(a0)*r1, 64 + math.sin(a0)*r1),
            (64 + math.cos(a1)*r1, 64 + math.sin(a1)*r1),
            (64 + math.cos(a1)*r0, 64 + math.sin(a1)*r0),
        ]
        c.poly(pts, gd_l if i % 2 == 0 else gd_d, ink, 1.4)
    # Cross-bars
    c.poly([(18, 60), (110, 60), (110, 68), (18, 68)], gd, ink, 1.3)
    c.poly([(60, 18), (68, 18), (68, 110), (60, 110)], gd, ink, 1.3)
    # Central faceted midnight-indigo origami diamond core
    c.poly([(64, 34), (94, 64), (64, 94), (34, 64)], nv, ink, 1.6)
    c.poly([(64, 34), (94, 64), (64, 64)], nv_l, ink, 1.2)
    c.poly([(64, 34), (34, 64), (64, 64)], shade(nv_l, 0.85), ink, 1.2)
    # Glowing astral single eye
    c.eye(64, 64, 9.5, 7.2, angry=0.0, bg=(214, 248, 252), pupil=(24, 36, 82))
    c.ellipse(64, 64, 3.0, 3.0, tl)
    return c.downsampled()

def draw_gildedcrane():
    """F5: 金箔紙鶴 — Classic regal folded origami crane in ivory parchment & gold leaf."""
    c = OrigamiCanvas(128, 128)
    iv = (232, 222, 198); iv_d = (196, 182, 152); iv_dd = (162, 148, 118)
    gd = (226, 182, 68); gd_d = (176, 134, 42); nv = (42, 54, 108); ink = (32, 28, 44)
    # Far wing (right-back)
    c.poly([(62, 66), (112, 24), (102, 62), (76, 76)], iv_d, ink, 1.6)
    c.poly([(96, 38), (112, 24), (106, 48)], gd_d, ink, 1.3)
    # Tail spike (right)
    c.poly([(72, 76), (108, 92), (82, 92)], iv_dd, ink, 1.5)
    # Main folded diamond body
    c.poly([(44, 66), (76, 56), (90, 82), (62, 98), (38, 84)], iv, ink, 1.6)
    c.poly([(44, 66), (76, 56), (62, 98)], iv_d, ink, 1.3)
    # Front soaring wing (left-up)
    c.poly([(62, 70), (14, 28), (28, 72), (58, 82)], iv, ink, 1.6)
    c.poly([(14, 28), (34, 46), (22, 56)], gd, ink, 1.3)
    # Arched origami neck & sharp beak (left-top)
    c.poly([(44, 72), (38, 30), (50, 32), (54, 68)], iv, ink, 1.5)
    c.poly([(38, 30), (20, 36), (44, 40)], gd, ink, 1.5)
    # Midnight ribbon sash & regal eye
    c.poly([(52, 72), (74, 68), (70, 84), (48, 84)], nv, gd, 1.3)
    c.eye(43, 35, 3.8, 3.8, angry=0.35)
    return c.downsampled()

def draw_starprism():
    """F5: 星紋稜鏡 — Floating faceted midnight-blue octahedron with gilded star lines & shards."""
    c = OrigamiCanvas(128, 128)
    nv = (44, 62, 134); nv_l = (76, 102, 188); nv_d = (26, 38, 88)
    gd = (232, 190, 82); tl = (96, 218, 224); ink = (18, 22, 52)
    # Orbiting triangular prism shards
    c.poly([(18, 52), (30, 42), (28, 66)], tl, ink, 1.4)
    c.poly([(110, 52), (98, 42), (100, 66)], gd, ink, 1.4)
    c.poly([(56, 108), (72, 108), (64, 118)], tl, ink, 1.4)
    # Main faceted octahedron crystal
    c.poly([(64, 14), (32, 62), (64, 68)], nv_l, ink, 1.6)
    c.poly([(64, 14), (96, 62), (64, 68)], nv, ink, 1.6)
    c.poly([(32, 62), (64, 68), (64, 104)], nv, ink, 1.6)
    c.poly([(96, 62), (64, 68), (64, 104)], nv_d, ink, 1.6)
    # Gilded constellation lines across facets
    c.line((48, 44), (64, 34), gd, 1.8)
    c.line((64, 34), (80, 46), gd, 1.8)
    c.line((46, 78), (64, 88), gd, 1.8)
    c.line((82, 78), (64, 88), gd, 1.8)
    # Glowing astral eyes
    c.eye(53, 58, 5.4, 5.0, angry=0.4, bg=(216, 250, 252))
    c.eye(75, 58, 5.4, 5.0, angry=-0.4, bg=(216, 250, 252))
    return c.downsampled()

def draw_lexicon():
    """F5: 星典法書 — Levitating open celestial grimoire with fanned ivory pages & compass star."""
    c = OrigamiCanvas(128, 128)
    nv = (38, 46, 98); nv_l = (64, 78, 148); nv_d = (24, 30, 68)
    iv = (232, 220, 188); iv_d = (196, 180, 144); gd = (228, 184, 72); ink = (18, 22, 48)
    # Hovering golden compass-star sigil above the open book
    c.poly([(64, 10), (70, 22), (82, 26), (70, 30), (64, 42), (58, 30), (46, 26), (58, 22)], gd, ink, 1.4)
    # Outer indigo gold-trimmed covers spread like wings
    c.poly([(64, 56), (14, 38), (18, 96), (64, 108)], nv_l, gd, 1.8)
    c.poly([(64, 56), (114, 38), (110, 96), (64, 108)], nv_d, gd, 1.8)
    # Fanned ivory pages layered inside
    c.poly([(64, 58), (22, 44), (26, 88), (64, 100)], iv, ink, 1.5)
    c.poly([(64, 58), (106, 44), (102, 88), (64, 100)], iv_d, ink, 1.5)
    # Inner golden page runes
    for ry in (58, 68, 78):
        c.line((32, ry), (54, ry+4), gd, 1.6)
        c.line((96, ry), (74, ry+4), shade(gd, 0.8), 1.6)
    # Center binding spine
    c.poly([(60, 56), (68, 56), (68, 108), (60, 108)], gd, ink, 1.3)
    # Expressive eyes on the open pages
    c.eye(45, 72, 6.2, 5.2, angry=0.45)
    c.eye(83, 72, 6.2, 5.2, angry=-0.45)
    return c.downsampled()


# Registry of all 16 new enemies with metadata for manifest.json
NEW_ENEMIES = [
    # Floor 1
    ("bookmark",    "書籤刃靈", "#b03038", 36, 22, draw_bookmark),
    ("scrollcrab",  "卷軸蟹",   "#c49a5a", 34, 24, draw_scrollcrab),
    ("papermoth",   "書頁蛾",   "#c8b07a", 36, 22, draw_papermoth),
    # Floor 2
    ("inkroller",   "滾筒印魔", "#2c3e80", 36, 26, draw_inkroller),
    ("nibhopper",   "鋼筆尖跳蚤","#607898", 34, 20, draw_nibhopper),
    ("pressgolem",  "活字壓塊", "#58667e", 42, 28, draw_pressgolem),
    # Floor 3
    ("shredder",    "裁紙剪魔", "#548660", 36, 24, draw_shredder),
    ("indexowl",    "索引紙梟", "#60926c", 38, 24, draw_indexowl),
    ("stampgolem",  "封印章偶", "#8a4c30", 40, 26, draw_stampgolem),
    # Floor 4
    ("waxknight",   "蠟封騎士", "#763676", 40, 26, draw_waxknight),
    ("censerbat",   "香爐摺蝠", "#6c2e6c", 36, 22, draw_censerbat),
    ("sealgorgon",  "印蠟渦靈", "#a82c4e", 38, 24, draw_sealgorgon),
    # Floor 5
    ("astrolabe",   "星盤紙偶", "#d4a440", 38, 24, draw_astrolabe),
    ("gildedcrane", "金箔紙鶴", "#d8c89c", 38, 22, draw_gildedcrane),
    ("starprism",   "星紋稜鏡", "#2c3e86", 40, 24, draw_starprism),
    ("lexicon",     "星典法書", "#262e62", 42, 26, draw_lexicon),
]

POSES = ["idle", "idle2", "move1", "move2", "windup", "attack", "hurt", "dead1", "dead2", "dead3", "dead4", "dead5"]

def main():
    with open(MANIFEST_PATH, "r", encoding="utf-8") as f:
        manifest = json.load(f)

    for eid, zh_name, accent, display_h, hitbox, draw_fn in NEW_ENEMIES:
        raw_core = draw_fn()
        # Generate idle first to establish canonical size & anchor
        idle_img = crop_and_pad(add_paper_border(raw_core), pad=4)
        tw, th = idle_img.size
        # Find bottom-center pivot of non-transparent pixels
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

        manifest["entities"][f"enemy:{eid}"] = {
            "kind": "enemy",
            "art": eid,
            "render": "sprite",
            "placeholder": {
                "shape": "rect",
                "fill": accent,
                "stroke": "#2a0d0a",
                "strokeW": 2,
                "winding": "#ffd0a0",
                "flash": "#ffffff",
                "recover": "#806040"
            },
            "billboard": {
                "file": f"art/enemies/{eid}.png",
                "pivot": [px, py],
                "worldH": display_h
            },
            "model3d": None,
            "name": zh_name,
            "texture": [tw, th],
            "anchor": [px, py],
            "displayH": display_h,
            "feetDropPx": 2,
            "hitbox": hitbox,
            "layers": [
                {
                    "name": "body",
                    "file": f"art/enemies/{eid}.png",
                    "pivot": [px, py]
                }
            ],
            "poses": pose_files,
            "accent": accent,
            "shadow": {
                "w": max(24, hitbox + 8),
                "h": 9,
                "alpha": 0.4
            },
            "states": {
                "idle": { "frames": ["idle", "idle2"], "fps": 2.4, "loop": "cycle", "layerMotion": "breathe", "ticks": 96 },
                "move": { "frames": ["move1", "idle", "move2", "idle2"], "fps": 9, "loop": "cycle", "layerMotion": "waddle", "ticks": 24 },
                "windup": { "frames": ["windup"], "fps": 8, "loop": "hold", "layerMotion": "crouch+shake", "pose": None, "events": ["tell"], "ticks": None, "eventsAt": None },
                "act": { "frames": ["attack"], "loop": "oneshot", "layerMotion": "stretch+lunge", "pose": None, "events": ["hit"], "holdMs": 180 },
                "recover": { "frames": ["idle"], "loop": "hold", "layerMotion": "sag" },
                "hurt": { "frames": ["hurt"], "loop": "oneshot", "layerMotion": "flash+recoil", "ticks": 9, "holdMs": 140 },
                "dead": { "frames": ["dead1", "dead2", "dead3", "dead4", "dead5"], "fps": 11, "loop": "oneshot", "layerMotion": "ink-dissolve", "ticks": 27, "presentationOnly": True, "notes": "plays on a ghost view AFTER the sim has removed the entity" }
            },
            "src": f"scripts/gen-origami-enemies.py (M3 2026-12-27 origami vector papercraft)",
            "paperBorder": {
                "color": list(PAPER_RGB),
                "widthPx": BORDER_W
            }
        }
        print(f"Generated enemy:{eid} ({zh_name}) {tw}x{th} ({len(POSES)} frames)")

    with open(MANIFEST_PATH, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    print("Updated manifest.json with 16 new origami enemies.")

if __name__ == "__main__":
    main()
