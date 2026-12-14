#!/usr/bin/env python3
"""Generate Mivo desktop icons (red ruby gem on Obsidian).

Icons are generated in CI instead of committed as binaries. The gem artwork
lives as base64 text in assets/mivo-gem.png.b64 at the repo root (text-only
pushes cannot carry binaries); this script decodes it, writes the Tauri
icon set, and drops src/logo.png for the sidebar brand mark.
Requires Pillow: pip install pillow
"""
import base64
import io
import os

from PIL import Image

HERE = os.path.dirname(__file__)
OUT = os.path.join(HERE, "..", "src-tauri", "icons")
SRC = os.path.join(HERE, "..", "src")
ASSETS = os.path.join(HERE, "..", "..", "assets")
COLORS = ["red", "purple", "gold", "blue", "green", "crimson"]
OBSIDIAN = (16, 16, 18, 255)


def gem(color: str = "red") -> Image.Image:
    path = os.path.join(ASSETS, f"mivo-gem-{color}.png.b64")
    if not os.path.exists(path):
        path = os.path.join(ASSETS, "mivo-gem.png.b64")
    with open(path) as f:
        return Image.open(io.BytesIO(base64.b64decode(f.read()))).convert("RGBA")


def draw(size: int) -> Image.Image:
    img = Image.new("RGBA", (size, size), OBSIDIAN)
    g = gem()
    target = int(size * 0.78)
    g.thumbnail((target, target), Image.LANCZOS)
    img.alpha_composite(g, ((size - g.width) // 2, (size - g.height) // 2))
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
    for color in COLORS:
        g = gem(color)
        g.thumbnail((128, 128), Image.LANCZOS)
        g.save(os.path.join(SRC, f"logo-{color}.png"))
    g = gem()
    g.thumbnail((128, 128), Image.LANCZOS)
    g.save(os.path.join(SRC, "logo.png"))
    print("icons written to", os.path.abspath(OUT))


if __name__ == "__main__":
    main()
