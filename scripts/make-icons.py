# 生成 Tauri 需要的图标：icon.ico + 各尺寸 png + 托盘小图
# 用法：python scripts/make-icons.py
import os
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src-tauri", "icons")
S = 1024          # 超采样画布
BASE = 512        # 实际输出基准

COLORS = [
    (124, 156, 255),
    (89, 211, 176),
    (242, 166, 90),
    (232, 118, 140),
    (168, 140, 255),
    (110, 200, 240),
    (240, 200, 110),
    (120, 226, 150),
]


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def rounded_plate(size, radius_ratio=0.225):
    """深色圆角底板 + 竖向渐变 + 顶部高光"""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    grad = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(grad)
    top, bottom = (36, 39, 52), (14, 15, 21)
    for y in range(size):
        d.line([(0, y), (size, y)], fill=lerp(top, bottom, y / (size - 1)) + (255,))
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [0, 0, size - 1, size - 1], radius=int(size * radius_ratio), fill=255
    )
    img.paste(grad, (0, 0), mask)
    return img, mask


def wheel_layer(size):
    """彩色环 + 中心亮点"""
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    c = size / 2
    r_out = size * 0.395
    r_in = size * 0.225
    n = len(COLORS)
    step = 360 / n
    for i, col in enumerate(COLORS):
        a0 = -90 + i * step + 2.2
        a1 = -90 + (i + 1) * step - 2.2
        d.pieslice([c - r_out, c - r_out, c + r_out, c + r_out], a0, a1, fill=col + (235,))
    # 挖掉内圈
    d.ellipse(
        [c - r_in, c - r_in, c + r_in, c + r_in],
        fill=(24, 26, 34, 255),
    )
    # 中心亮点
    d.ellipse(
        [c - size * 0.105, c - size * 0.105, c + size * 0.105, c + size * 0.105],
        fill=(238, 241, 250, 255),
    )
    d.ellipse(
        [c - size * 0.045, c - size * 0.045, c + size * 0.045, c + size * 0.045],
        fill=(32, 35, 46, 235),
    )
    return layer


def build_icon():
    plate, _ = rounded_plate(S)
    plate.alpha_composite(wheel_layer(S))
    return plate.resize((BASE, BASE), Image.LANCZOS)


def build_tray():
    """托盘小图：透明底，环更粗，方便 16px 下辨认"""
    size = 64
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    c = size / 2
    r_out = size * 0.47
    r_in = size * 0.2
    n = len(COLORS)
    step = 360 / n
    for i, col in enumerate(COLORS):
        d.pieslice(
            [c - r_out, c - r_out, c + r_out, c + r_out],
            -90 + i * step + 3,
            -90 + (i + 1) * step - 3,
            fill=col + (255,),
        )
    d.ellipse([c - r_in, c - r_in, c + r_in, c + r_in], fill=(22, 24, 32, 255))
    d.ellipse([c - size * 0.13, c - size * 0.13, c + size * 0.13, c + size * 0.13], fill=(240, 243, 252, 255))
    return img


def main():
    os.makedirs(OUT, exist_ok=True)
    icon = build_icon()
    icon.save(os.path.join(OUT, "icon.png"))

    def small(name, px):
        icon.resize((px, px), Image.LANCZOS).save(os.path.join(OUT, name))

    small("128x128@2x.png", 256)
    small("128x128.png", 128)
    small("32x32.png", 32)
    icon.save(
        os.path.join(OUT, "icon.ico"),
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    build_tray().save(os.path.join(OUT, "tray.png"))
    for name, px in (("Square30x30Logo.png", 30), ("Square44x44Logo.png", 44),
                     ("Square71x71Logo.png", 71), ("Square89x89Logo.png", 89),
                     ("Square107x107Logo.png", 107), ("Square142x142Logo.png", 142),
                     ("Square150x150Logo.png", 150), ("Square284x284Logo.png", 284),
                     ("Square310x310Logo.png", 310), ("StoreLogo.png", 50)):
        small(name, px)
    print("icons ->", OUT)
    for f in sorted(os.listdir(OUT)):
        print("  ", f, os.path.getsize(os.path.join(OUT, f)), "bytes")


if __name__ == "__main__":
    main()
