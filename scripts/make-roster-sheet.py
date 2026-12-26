import os
from PIL import Image, ImageDraw, ImageFont

OUT_DIR = "/workspace/wanjuan-labyrinth-shots-m3/dec27-enemies"
os.makedirs(OUT_DIR, exist_ok=True)
ART = "/workspace/wanjuan-labyrinth/public/art/enemies"

FLOORS = [
    ("第 1 層・古籍藏書室", "#3b2c1e", [
        ("tome", "厚書魔", "重書砸震"),
        ("worm", "蠹蟲", "鑽頁伏擊"),
        ("bookmark", "書籤刃靈", "迴旋書籤"),
        ("scrollcrab", "卷軸蟹", "卷鉗突咬"),
        ("papermoth", "書頁蛾", "折線粉彈"),
    ]),
    ("第 2 層・墨水工坊", "#1f2b44", [
        ("inkblot", "墨漬怪", "飛墨撲擊"),
        ("spitter", "噴墨靈", "三叉噴墨"),
        ("inkroller", "滾筒印魔", "雙軌墨線"),
        ("nibhopper", "鋼筆尖跳蚤", "彈壁墨針"),
        ("pressgolem", "活字壓塊", "活字擴散環"),
    ]),
    ("第 3 層・檔案庫", "#22362a", [
        ("charger", "衝鋒書", "貫穿衝鋒"),
        ("turret", "書架砲台", "十字轉向砲"),
        ("shredder", "裁紙剪魔", "寬弧裁切"),
        ("indexowl", "索引紙梟", "六向螺旋彈"),
        ("stampgolem", "封印章偶", "三段裂印"),
    ]),
    ("第 4 層・燭光抄本廳", "#381f38", [
        ("ember", "餘燼抄寫員", "燭火地柱"),
        ("bomber", "紙炸彈", "拋弧火囊"),
        ("waxknight", "蠟封騎士", "環刃齊發"),
        ("censerbat", "香爐摺蝠", "掃掠燭光束"),
        ("sealgorgon", "印蠟渦靈", "引流吸爆"),
    ]),
    ("第 5 層・館長的大圖書館", "#182040", [
        ("scribe", "抄寫員", "精準狙墨"),
        ("astrolabe", "星盤紙偶", "斜向星芒爆"),
        ("gildedcrane", "金箔紙鶴", "召喚爆紙鶴"),
        ("starprism", "星紋稜鏡", "分裂星簇彈"),
        ("lexicon", "星典法書", "三星落陣"),
    ]),
]

# Find CJK font
font_candidates = [
    "/workspace/wanjuan-labyrinth/public/fonts/NotoSansTC-Regular.woff2",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]
font_path = next((p for p in font_candidates if os.path.exists(p) and not p.endswith(".woff2")), None)
def get_font(sz):
    return ImageFont.truetype(font_path, sz) if font_path else ImageFont.load_default()

W, H = 1120, 940
img = Image.new("RGBA", (W, H), (24, 19, 16, 255))
draw = ImageDraw.Draw(img)

f_title = get_font(22)
f_floor = get_font(16)
f_name = get_font(15)
f_move = get_font(12)

draw.text((24, 14), "《萬卷迷城》5 層 × 5 種＝25 種完全不重複摺紙敵人與招式一覽", fill=(244, 218, 138, 255), font=f_title)

for fi, (flabel, bg_hex, enemies) in enumerate(FLOORS):
    y0 = 54 + fi * 174
    r = int(bg_hex[1:3], 16); g = int(bg_hex[3:5], 16); b = int(bg_hex[5:7], 16)
    draw.rounded_rectangle([18, y0, W - 18, y0 + 164], radius=10, fill=(r, g, b, 255), outline=(198, 168, 108, 255), width=2)
    draw.text((32, y0 + 8), flabel, fill=(244, 224, 168, 255), font=f_floor)
    for ei, (eid, zh, mv) in enumerate(enemies):
        cx = 132 + ei * 212
        cy = y0 + 82
        draw.rounded_rectangle([cx - 94, y0 + 34, cx + 94, y0 + 156], radius=8, fill=(0, 0, 0, 68), outline=(235, 220, 185, 80), width=1)
        sp = Image.open(os.path.join(ART, f"{eid}.png")).convert("RGBA")
        # Scale smoothly to fit 86x86
        scale = min(84 / sp.width, 84 / sp.height)
        nw, nh = max(1, int(sp.width * scale)), max(1, int(sp.height * scale))
        sp = sp.resize((nw, nh), Image.Resampling.LANCZOS)
        img.paste(sp, (cx - nw // 2, cy - nh // 2), sp)
        draw.text((cx, y0 + 124), f"{zh} ({eid})", fill=(248, 240, 220, 255), font=f_name, anchor="mt")
        draw.text((cx, y0 + 141), f"招式：{mv}", fill=(255, 198, 128, 255), font=f_move, anchor="mt")

out_path = os.path.join(OUT_DIR, "roster-all-25.png")
img.save(out_path)
print("Saved", out_path, "using font:", font_path)
