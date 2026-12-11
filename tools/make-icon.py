# Lab Pocket のアイコンを描く（緑の角丸。写真＝カメラと、今日の順番＝タスクシュートの時計・▶ を組み合わせる）
#   python3 tools/make-icon.py            … icons/ に書く（いま使う案）
#   python3 tools/make-icon.py --preview  … 案を並べた画像を1枚書く（選ぶとき用）
import sys
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "icons"
GREEN = (15, 110, 86, 255)
WHITE = (255, 255, 255, 255)
ORANGE = (240, 150, 40, 255)
USE = "B"  # いま使う案


def base(W, maskable):
    img = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if maskable:
        d.rectangle([0, 0, W, W], fill=GREEN)  # 端末が形を切り抜くので全面を塗る
        k = 0.62
    else:
        d.rounded_rectangle([0, 0, W - 1, W - 1], radius=int(W * 0.22), fill=GREEN)
        k = 0.78
    return img, d, k


def hands(d, cx, cy, r, color, width):
    # 時計の針（10時10分ごろ。左上と右上）
    d.line([cx, cy, cx - r * 0.55, cy - r * 0.45], fill=color, width=width)
    d.line([cx, cy, cx + r * 0.62, cy - r * 0.55], fill=color, width=width)
    d.ellipse([cx - width, cy - width, cx + width, cy + width], fill=color)


def play(d, cx, cy, r, color):
    # ▶（円の中心に重心を合わせる）
    d.polygon([(cx - r * 0.42, cy - r * 0.55), (cx - r * 0.42, cy + r * 0.55), (cx + r * 0.6, cy)], fill=color)


def camera(d, cx, cy, w, h, fg, bg):
    top = cy - h / 2
    d.rounded_rectangle([cx - w / 2, top, cx + w / 2, top + h], radius=int(h * 0.18), fill=fg)
    hw, hh = w * 0.36, h * 0.2
    d.rounded_rectangle([cx - hw / 2, top - hh * 0.8, cx + hw / 2, top + hh * 0.5], radius=int(hh * 0.4), fill=fg)
    return top


def draw_A(size, maskable=False):
    # A：カメラのレンズが時計になっている
    s = 4
    W = size * s
    img, d, k = base(W, maskable)
    cx = cy = W / 2
    bw, bh = W * 0.66 * k, W * 0.46 * k
    top = camera(d, cx, cy + W * 0.03 * k, bw, bh, WHITE, GREEN)
    lc = top + bh / 2
    r = bh * 0.38
    d.ellipse([cx - r, lc - r, cx + r, lc + r], fill=GREEN)
    r2 = r * 0.78
    d.ellipse([cx - r2, lc - r2, cx + r2, lc + r2], fill=WHITE)
    hands(d, cx, lc, r2, GREEN, max(2, int(W * 0.018 * k)))
    fr = W * 0.025 * k
    fx, fy = cx + bw / 2 - W * 0.07 * k, top + W * 0.06 * k
    d.ellipse([fx - fr, fy - fr, fx + fr, fy + fr], fill=ORANGE)
    return img.resize((size, size), Image.LANCZOS)


def draw_B(size, maskable=False):
    # B：カメラの右下に、オレンジの丸に ▶ の札
    s = 4
    W = size * s
    img, d, k = base(W, maskable)
    cx, cy = W / 2 - W * 0.05 * k, W / 2 - W * 0.04 * k
    bw, bh = W * 0.6 * k, W * 0.42 * k
    top = camera(d, cx, cy, bw, bh, WHITE, GREEN)
    lc = top + bh / 2
    r = bh * 0.34
    d.ellipse([cx - r, lc - r, cx + r, lc + r], fill=GREEN)
    r2 = r * 0.6
    d.ellipse([cx - r2, lc - r2, cx + r2, lc + r2], fill=WHITE)
    br = W * 0.19 * k
    bx, by = W / 2 + W * 0.25 * k, W / 2 + W * 0.25 * k
    d.ellipse([bx - br - W * 0.02 * k, by - br - W * 0.02 * k, bx + br + W * 0.02 * k, by + br + W * 0.02 * k], fill=GREEN)
    d.ellipse([bx - br, by - br, bx + br, by + br], fill=ORANGE)
    play(d, bx, by, br * 0.9, WHITE)
    return img.resize((size, size), Image.LANCZOS)


def draw_C(size, maskable=False):
    # C：ストップウォッチの文字盤の中に小さなカメラ
    s = 4
    W = size * s
    img, d, k = base(W, maskable)
    cx, cy = W / 2, W / 2 + W * 0.05 * k
    R = W * 0.36 * k
    lw = int(W * 0.055 * k)
    # 上のボタンと横のつまみ
    d.rounded_rectangle([cx - W * 0.07 * k, cy - R - W * 0.13 * k, cx + W * 0.07 * k, cy - R - W * 0.06 * k], radius=int(W * 0.02 * k), fill=WHITE)
    d.rectangle([cx - W * 0.025 * k, cy - R - W * 0.07 * k, cx + W * 0.025 * k, cy - R + lw * 0.5], fill=WHITE)
    d.ellipse([cx - R, cy - R, cx + R, cy + R], outline=WHITE, width=lw)
    # 目盛り（上下左右）
    for dx, dy in ((0, -1), (1, 0), (0, 1), (-1, 0)):
        a, b = R * 0.72, R * 0.86
        d.line([cx + dx * a, cy + dy * a, cx + dx * b, cy + dy * b], fill=WHITE, width=max(2, int(W * 0.022 * k)))
    # 中のカメラ
    bw, bh = R * 0.95, R * 0.62
    top = camera(d, cx, cy + R * 0.04, bw, bh, ORANGE, GREEN)
    lc = top + bh / 2
    r = bh * 0.32
    d.ellipse([cx - r, lc - r, cx + r, lc + r], fill=GREEN)
    r2 = r * 0.55
    d.ellipse([cx - r2, lc - r2, cx + r2, lc + r2], fill=ORANGE)
    return img.resize((size, size), Image.LANCZOS)


DRAW = {"A": draw_A, "B": draw_B, "C": draw_C}

if "--preview" in sys.argv:
    # 案を並べる（上の段は角丸、下の段は丸く切り抜かれたとき＝Android の形）
    n = len(DRAW)
    cell = 300
    sheet = Image.new("RGBA", (cell * n, cell * 2 + 40), (246, 245, 241, 255))
    d = ImageDraw.Draw(sheet)
    for i, (name, fn) in enumerate(DRAW.items()):
        sheet.alpha_composite(fn(220), (i * cell + 40, 30))
        m = fn(220, maskable=True)
        mask = Image.new("L", m.size, 0)
        ImageDraw.Draw(mask).ellipse([0, 0, m.size[0] - 1, m.size[1] - 1], fill=255)
        circ = Image.new("RGBA", m.size, (0, 0, 0, 0))
        circ.paste(m, (0, 0), mask)
        sheet.alpha_composite(circ, (i * cell + 40, cell + 20))
        d.text((i * cell + 140, 5), name, fill=(40, 40, 40, 255))
    out = Path(sys.argv[sys.argv.index("--preview") + 1]) if len(sys.argv) > sys.argv.index("--preview") + 1 else OUT / "preview.png"
    sheet.convert("RGB").save(out)
    print("preview written to", out)
else:
    OUT.mkdir(exist_ok=True)
    fn = DRAW[USE]
    fn(192).save(OUT / "icon-192.png")
    fn(512).save(OUT / "icon-512.png")
    fn(512, maskable=True).save(OUT / "icon-maskable-512.png")
    print("icons written to", OUT)
