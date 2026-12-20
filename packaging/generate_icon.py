from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

OUT_PNG = Path(__file__).resolve().parent / "SubPulse.png"


def lerp_color(c1, c2, t: float):
    return tuple(int(c1[i] + (c2[i] - c1[i]) * t) for i in range(3))


def make_squircle_mask(size: int, margin: int, power: float = 5.0) -> Image.Image:
    # Draw at 2x resolution then downsample for razor-sharp edges
    mask = Image.new("L", (size, size), 0)
    cx = size / 2.0
    cy = size / 2.0
    r = (size - 2 * margin) / 2.0
    pixels = mask.load()
    for y in range(size):
        dy = abs((y + 0.5 - cy) / r)
        if dy > 1.05:
            continue
        for x in range(size):
            dx = abs((x + 0.5 - cx) / r)
            if dx > 1.05:
                continue
            d = (dx ** power + dy ** power) ** (1.0 / power)
            if d <= 0.992:
                pixels[x, y] = 255
            elif d < 1.008:
                alpha = (1.008 - d) / 0.016
                pixels[x, y] = int(max(0, min(255, alpha * 255)))
    return mask


def generate_icon() -> Path:
    size = 1024
    margin = 92

    # Diagonal rich indigo -> electric blue -> violet macOS gradient
    bg = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    grad = Image.new("RGBA", (size, size), (0, 0, 0, 255))
    gpx = grad.load()
    c_tl = (18, 28, 72)
    c_mid = (16, 118, 255)
    c_br = (138, 72, 246)
    for y in range(size):
        for x in range(size):
            t = (x * 0.55 + y * 0.45) / size
            if t < 0.5:
                col = lerp_color(c_tl, c_mid, t * 2.0)
            else:
                col = lerp_color(c_mid, c_br, (t - 0.5) * 2.0)
            # Subtle radial sheen toward top-left
            dist = math.hypot((x - size * 0.34) / size, (y - size * 0.28) / size)
            glow = max(0.0, 1.0 - dist * 1.9) * 0.32
            r = min(255, int(col[0] + 255 * glow * 0.45))
            g = min(255, int(col[1] + 255 * glow * 0.65))
            b = min(255, int(col[2] + 255 * glow * 0.95))
            gpx[x, y] = (r, g, b, 255)

    mask = make_squircle_mask(size, margin, power=4.6)

    # Soft macOS drop shadow under the squircle
    shadow_layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    shadow_mask = mask.copy().point(lambda v: int(v * 0.48))
    shadow_layer.paste((4, 6, 18, 255), (0, 22), shadow_mask)
    shadow_layer = shadow_layer.filter(ImageFilter.GaussianBlur(28))
    bg.alpha_composite(shadow_layer)

    # Paste rounded gradient tile
    bg.paste(grad, (0, 0), mask)

    # Subtle glossy inner rim
    inner_mask = make_squircle_mask(size, margin + 6, power=4.6)
    rim = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    rim_draw = ImageDraw.Draw(rim)
    rim_draw.rectangle([0, 0, size, size], fill=(255, 255, 255, 55))
    rim_only = Image.new("L", (size, size), 0)
    mpx = mask.load()
    ipx = inner_mask.load()
    rpx = rim_only.load()
    for y in range(size):
        for x in range(size):
            diff = mpx[x, y] - ipx[x, y]
            if diff > 0:
                # Brighter on top edge
                top_weight = max(0.25, 1.0 - (y / size) * 0.85)
                rpx[x, y] = int(diff * top_weight)
    rim.putalpha(rim_only)
    bg.alpha_composite(rim)

    # Crisp glowing pulse waveform glyph
    pts = [
        (246, 540),
        (366, 540),
        (428, 360),
        (518, 690),
        (596, 422),
        (656, 540),
        (778, 540),
    ]

    # Glow pass
    glow_layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(glow_layer)
    gdraw.line(pts, fill=(130, 225, 255, 190), width=78, joint="curve")
    for px, py in pts:
        gdraw.ellipse([px - 39, py - 39, px + 39, py + 39], fill=(130, 225, 255, 190))
    glow_layer = glow_layer.filter(ImageFilter.GaussianBlur(28))
    bg.alpha_composite(glow_layer)

    # Main crisp white pulse line with rounded caps
    glyph = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(glyph)
    stroke = 58
    draw.line(pts, fill=(255, 255, 255, 255), width=stroke, joint="curve")
    r_cap = stroke // 2
    for px, py in pts:
        draw.ellipse([px - r_cap, py - r_cap, px + r_cap, py + r_cap], fill=(255, 255, 255, 255))

    # Subtle accent pulse dot at the right end
    dx, dy = pts[-1]
    dot_r = 20
    draw.ellipse([dx - dot_r, dy - dot_r, dx + dot_r, dy + dot_r], fill=(120, 250, 195, 255))

    bg.alpha_composite(glyph)
    bg.save(OUT_PNG, "PNG")
    out_icns = OUT_PNG.with_suffix(".icns")
    bg.save(
        out_icns,
        format="ICNS",
        sizes=[(16, 16), (32, 32), (64, 64), (128, 128), (256, 256), (512, 512), (1024, 1024)],
    )
    print(f"Generated {OUT_PNG} and {out_icns}")
    return out_icns


if __name__ == "__main__":
    generate_icon()
