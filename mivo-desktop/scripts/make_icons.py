#!/usr/bin/env python3
"""Generate Mivo desktop icons (ivory m + red play triangle on Obsidian).

Icons are generated in CI instead of committed as binaries.
Requires Pillow: pip install pillow
"""
import os

from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(__file__), "..", "src-tauri", "icons")
OBSIDIAN = (16, 16, 18, 255)
IVORY = (242, 238, 238, 255)
RED = (240, 68, 82, 255)


def draw(size: int) -> Image.Image:
    img = Image.new("RGBA", (size, size), OBSIDIAN)
    d = ImageDraw.Draw(img)
    s = size / 512.0
    # Lowercase m: three vertical stems joined by arches (simple geometry).
    stem_w = 56 * s
    top = 150 * s
    bottom = 380 * s
    xs = [90 * s, 228 * s, 366 * s]
    for x in xs:
        d.rectangle([x, top, x + stem_w, bottom], fill=IVORY)
    # Arch tops connecting stems.
    d.rectangle([xs[0], top, xs[1] + stem_w, top + stem_w], fill=IVORY)
    d.rectangle([xs[1], top, xs[2] + stem_w, top + stem_w], fill=IVORY)
    # Red play triangle, top-right (the dot of the i in the wordmark).
    cx, cy, r = 400 * s, 92 * s, 44 * s
    d.polygon([(cx - r * 0.7, cy - r), (cx - r * 0.7, cy + r), (cx + r, cy)], fill=RED)
    return img


def main() -> None:
    os.makedirs(OUT, exist_ok=True)
    base = draw(512)
    base.save(os.path.join(OUT, "icon.png"))
    base.resize((32, 32), Image.LANCZOS).save(os.path.join(OUT, "32x32.png"))
    base.resize((128, 128), Image.LANCZOS).save(os.path.join(OUT, "128x128.png"))
    base.resize((256, 256), Image.LANCZOS).save(os.path.join(OUT, "128x128@2x.png"))
    base.save(
        os.path.join(OUT, "icon.ico"),
        sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    print("icons written to", os.path.abspath(OUT))


if __name__ == "__main__":
    main()
