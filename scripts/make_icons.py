"""Generate ULTRON's PWA icons (glowing red core on black).

Run from the repo root:
    uv run --with pillow scripts/make_icons.py
"""

from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

RED = (255, 48, 70)
CYAN = (46, 230, 255)
PINK = (255, 140, 152)
HOT = (255, 238, 240)
ROOT = Path(__file__).resolve().parent.parent
ICONS = ROOT / "frontend" / "public" / "icons"


def lerp(a: tuple[int, int, int], b: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))  # type: ignore[return-value]


def render(size: int, *, safe: float = 1.0) -> Image.Image:
    s = size * 4  # supersample for smooth edges
    img = Image.new("RGBA", (s, s), (0, 0, 0, 255))
    c = s / 2
    r = s / 2 * safe

    # red bloom
    grad = ImageChops.invert(Image.radial_gradient("L").resize((int(r * 2), int(r * 2))))
    grad = grad.point(lambda v: int((v / 255) ** 2.4 * 150))
    bloom = Image.new("RGBA", grad.size, RED + (0,))
    bloom.putalpha(grad)
    img.alpha_composite(bloom, (int(c - r), int(c - r)))

    draw = ImageDraw.Draw(img)
    # cyan tick ring
    rt = r * 0.9
    for i in range(72):
        a = i / 72 * math.tau
        long = i % 6 == 0
        length = r * (0.07 if long else 0.032)
        width = max(1, int(s * (0.0075 if long else 0.0038)))
        alpha = int(255 * (0.85 if long else 0.4))
        draw.line(
            [(c + math.cos(a) * rt, c + math.sin(a) * rt), (c + math.cos(a) * (rt - length), c + math.sin(a) * (rt - length))],
            fill=CYAN + (alpha,),
            width=width,
        )

    # red arc segments with glow
    arcs = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    ad = ImageDraw.Draw(arcs)
    r2 = r * 0.72
    box = [c - r2, c - r2, c + r2, c + r2]
    for start, length in [(0, 0.9), (1.25, 0.35), (2.1, 1.3), (3.9, 0.6), (4.8, 0.9)]:
        ad.arc(box, math.degrees(start), math.degrees(start + length), fill=RED + (255,), width=max(2, int(s * 0.018)))
    img.alpha_composite(arcs.filter(ImageFilter.GaussianBlur(s * 0.014)))
    img.alpha_composite(arcs)

    # core orb: concentric discs from red to white-hot, then softened
    orb = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    od = ImageDraw.Draw(orb)
    core = r * 0.42
    steps = 90
    for k in range(steps):
        t = k / (steps - 1)
        radius = core * (1 - t * 0.92)
        color = lerp(RED, PINK, min(1, t * 1.8)) if t < 0.55 else lerp(PINK, HOT, (t - 0.55) / 0.45)
        alpha = int(255 * min(1, 0.12 + t * 1.6))
        od.ellipse([c - radius, c - radius, c + radius, c + radius], fill=color + (alpha,))
    img.alpha_composite(orb.filter(ImageFilter.GaussianBlur(s * 0.03)))
    img.alpha_composite(orb.filter(ImageFilter.GaussianBlur(s * 0.008)))

    return img.resize((size, size), Image.Resampling.LANCZOS)


def main() -> None:
    ICONS.mkdir(parents=True, exist_ok=True)
    render(192).save(ICONS / "icon-192.png", optimize=True)
    render(512).save(ICONS / "icon-512.png", optimize=True)
    render(512, safe=0.78).save(ICONS / "maskable-512.png", optimize=True)
    render(180, safe=0.9).convert("RGB").save(ICONS / "apple-touch-icon.png", optimize=True)
    render(256).save(ROOT / "frontend" / "app" / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
    print("icons written to", ICONS)


if __name__ == "__main__":
    main()
