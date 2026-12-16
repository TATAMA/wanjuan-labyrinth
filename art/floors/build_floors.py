"""M3 floor dioramas: publish the sliced set pieces (art/floors/preview/, from slice_setpieces.py) and draw one seamless floor
material per floor (Pillow + numpy), then write public/art/floors/manifest-fragment.json (entities floor:1 .. floor:5).
Floor materials follow docs/REDESIGN-M3.md section 5 and stay low-contrast and dark (floor 1 darkest): they are 'tex-*' poses,
fully opaque, so the paper-border check skips them; every set piece has the even PAPER border."""
import glob, json, os, shutil
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
OUT = os.path.join(ROOT, 'public', 'art', 'floors')
PAPER = (241, 233, 214)
T = 128   # texture px for 2 x 2 game tiles (2x resolution)


def noise(seed, amp):
    rng = np.random.default_rng(seed)
    n = rng.normal(0, 1, (T // 8, T // 8))
    n = np.asarray(Image.fromarray(((n - n.min()) / (np.ptp(n) + 1e-6) * 255).astype('uint8')).resize((T, T), Image.BICUBIC)).astype(np.float32) / 255 - 0.5
    return n * amp


def material(fl):
    im = Image.new('RGB', (T, T)); d = ImageDraw.Draw(im)
    if fl == 1:      # dark walnut parquet (herringbone-ish planks)
        base = (34, 26, 20)
        d.rectangle([0, 0, T, T], fill=base)
        for i in range(8):
            for j in range(4):
                x, y = i * 16, j * 32 + (16 if i % 2 else 0)
                c = tuple(int(v * (0.94 + 0.1 * ((i * 7 + j * 3) % 5) / 4)) for v in (38, 29, 22))
                d.rectangle([x + 1, y + 1, x + 15, y + 31], fill=c)
                d.rectangle([x + 1, (y + 32) % T + 1, x + 15, (y + 32) % T + 31], fill=c)
                d.line([x + 4, y + 6, x + 4, y + 26], fill=tuple(v + 3 for v in c))
    elif fl == 2:    # indigo blotting-paper tiles with faint ink speckles
        d.rectangle([0, 0, T, T], fill=(24, 30, 48))
        for i in range(2):
            for j in range(2):
                d.rectangle([i * 64 + 2, j * 64 + 2, i * 64 + 61, j * 64 + 61], fill=(28, 35, 56))
        rng = np.random.default_rng(2)
        for _ in range(26):
            x, y, r = rng.integers(0, T), rng.integers(0, T), rng.integers(1, 4)
            d.ellipse([x - r, y - r, x + r, y + r], fill=(20, 26, 44))
    elif fl == 3:    # sage ledger paper grid
        d.rectangle([0, 0, T, T], fill=(27, 36, 30))
        for k in range(0, T, 16): d.line([0, k, T, k], fill=(34, 46, 38))
        for k in range(0, T, 64): d.line([k + 10, 0, k + 10, T], fill=(46, 58, 44))
    elif fl == 4:    # plum tiles with candle-gold corner trim
        d.rectangle([0, 0, T, T], fill=(30, 18, 28))
        for i in range(2):
            for j in range(2):
                x, y = i * 64, j * 64
                d.rectangle([x + 2, y + 2, x + 61, y + 61], fill=(38, 22, 35))
                for (cx, cy) in ((x + 2, y + 2), (x + 61, y + 2), (x + 2, y + 61), (x + 61, y + 61)):
                    d.rectangle([cx - 1, cy - 1, cx + 1, cy + 1], fill=(70, 54, 38))
    else:            # midnight star-chart paper
        d.rectangle([0, 0, T, T], fill=(20, 26, 46))
        d.ellipse([14, 14, 114, 114], outline=(44, 46, 60)); d.ellipse([40, 40, 88, 88], outline=(40, 42, 58))
        d.line([0, 64, T, 64], fill=(36, 40, 58)); d.line([64, 0, 64, T], fill=(36, 40, 58))
        rng = np.random.default_rng(5)
        for _ in range(14):
            x, y = rng.integers(0, T), rng.integers(0, T); d.point((int(x), int(y)), fill=(120, 108, 70))
    a = np.asarray(im).astype(np.float32)
    a += noise(fl, 6)[..., None]
    return Image.fromarray(np.clip(a, 0, 255).astype('uint8')).filter(ImageFilter.SMOOTH)


if __name__ == '__main__':
    if os.path.isdir(OUT): shutil.rmtree(OUT)
    os.makedirs(OUT)
    ents = {}
    for fl in range(1, 6):
        poses = {}
        for f in sorted(glob.glob(os.path.join(HERE, 'preview', f'floor{fl}-*.png'))):
            nm = os.path.basename(f)[len(f'floor{fl}-'):-4]
            shutil.copy(f, os.path.join(OUT, os.path.basename(f)))
            poses[nm] = f'art/floors/{os.path.basename(f)}'
        material(fl).save(os.path.join(OUT, f'floor{fl}-tex-floor.png'))
        poses['tex-floor'] = f'art/floors/floor{fl}-tex-floor.png'
        ents[f'floor:{fl}'] = {'kind': 'floor', 'render': 'sprite', 'art': f'floor{fl}', 'poses': poses,
                               'paperBorder': {'color': list(PAPER), 'widthPx': 6.0},
                               'src': f'art/floors/raw/floor{fl}-setpieces.jpg (GenerateImage, concept docs/m3proposal) + build_floors.py'}
    json.dump({'entities': ents}, open(os.path.join(OUT, 'manifest-fragment.json'), 'w'), ensure_ascii=False, indent=1)
    print({k: len(v['poses']) for k, v in ents.items()})
