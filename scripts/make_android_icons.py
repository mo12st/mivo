#!/usr/bin/env python3
"""Regenerate Android legacy mipmap launcher PNGs from the committed logo.

Source of truth is assets/mivo-gem.png.b64 (base64 text, so it can travel
through text-only pushes; the PNGs it produces are binaries). The adaptive
icon itself is the faceted vector in res/drawable/ic_launcher_foreground.xml.
Requires Pillow: pip install pillow
"""
import base64
import io
import os

from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(__file__), "..")
OBSIDIAN = (16, 16, 18, 255)
SIZES = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}


COLORS = ["red", "purple", "gold", "blue", "green", "crimson"]


def gem(color: str = "red") -> Image.Image:
    path = os.path.join(ROOT, "assets", f"mivo-gem-{color}.png.b64")
    if not os.path.exists(path):  # red also lives under the original name
        path = os.path.join(ROOT, "assets", "mivo-gem.png.b64")
    with open(path) as f:
        return Image.open(io.BytesIO(base64.b64decode(f.read()))).convert("RGBA")


def icon(size: int, round_: bool, color: str = "red") -> Image.Image:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    bg = Image.new("RGBA", (size, size), OBSIDIAN)
    if round_:
        mask = Image.new("L", (size, size), 0)
        ImageDraw.Draw(mask).ellipse([0, 0, size - 1, size - 1], fill=255)
        img.paste(bg, (0, 0), mask)
    else:
        img.paste(bg, (0, 0))
    g = gem(color)
    if color == "crimson":
        # Crimson asset is a full gradient tile, not a transparent gem:
        # it fills the whole icon (circular mask applied above for round).
        tile = g.resize((size, size), Image.LANCZOS)
        if round_:
            img.alpha_composite(tile)
            img.putalpha(mask)
        else:
            img.alpha_composite(tile)
        return img
    target = int(size * 0.72)
    g.thumbnail((target, target), Image.LANCZOS)
    img.alpha_composite(g, ((size - g.width) // 2, (size - g.height) // 2))
    return img


def main() -> None:
    for density, size in SIZES.items():
        out = os.path.join(ROOT, "app", "src", "main", "res", f"mipmap-{density}")
        os.makedirs(out, exist_ok=True)
        icon(size, False).save(os.path.join(out, "ic_launcher.png"))
        icon(size, True).save(os.path.join(out, "ic_launcher_round.png"))
        for color in COLORS[1:]:
            icon(size, False, color).save(os.path.join(out, f"ic_launcher_{color}.png"))
            icon(size, True, color).save(os.path.join(out, f"ic_launcher_{color}_round.png"))
    print("android mipmaps written")


if __name__ == "__main__":
    main()
