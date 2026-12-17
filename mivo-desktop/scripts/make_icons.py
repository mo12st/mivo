#!/usr/bin/env python3
"""Generate Mivo desktop icons (crimson gem tile, the default icon).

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


def icon_master() -> Image.Image:
    """The app/setup icon master: the cleaned crystal, 1024x1024 RGBA.

    Supplied by Mostafa 2026-12-18 as a PNG with real transparency (the
    checkerboard from the earlier JPEG removed). Every icon size below is
    generated from this one file, so the .ico carries genuine per-size
    renders rather than one bitmap scaled down.
    """
    path = os.path.join(ASSETS, "mivo-icon-master.png.b64")
    with open(path) as f:
        return Image.open(io.BytesIO(base64.b64decode(f.read()))).convert("RGBA")


def icon_small_master() -> Image.Image:
    """Small-size icon master: the same crystal, tuned for 16-48px.

    Supplied by Mostafa 2026-12-18 and approved against the detailed render at
    16/24/32/48. Unsharpened, contrast 1.22, quantised to 8 colours, alpha
    clamped at 70/190 so the silhouette and the facets survive downscaling. The
    detailed master above still supplies 64px and up.
    """
    path = os.path.join(ASSETS, "mivo-icon-small-master.png.b64")
    with open(path) as f:
        return Image.open(io.BytesIO(base64.b64decode(f.read()))).convert("RGBA")


def isolated_gem() -> Image.Image:
    """Gem stone cut out from its background (transparent), for in-app logo."""
    path = os.path.join(ASSETS, "mivo-gem-isolated.png.b64")
    with open(path) as f:
        return Image.open(io.BytesIO(base64.b64decode(f.read()))).convert("RGBA")


def draw(size: int) -> Image.Image:
    # App and setup icon: the cleaned crystal master, scaled from 1024.
    return icon_master().resize((size, size), Image.LANCZOS)


def write_ico(path: str, frames) -> None:
    """Write a multi-size ICO, one rendered PNG per (size, master) pair.

    Windows Vista and later read PNG-compressed frames at every size, so each
    entry is a real render from its own master instead of one bitmap scaled.
    """
    import struct

    payloads = []
    for size, image in frames:
        buf = io.BytesIO()
        image.resize((size, size), Image.LANCZOS).save(buf, format="PNG")
        payloads.append((size, buf.getvalue()))

    header = struct.pack("<HHH", 0, 1, len(payloads))
    offset = 6 + 16 * len(payloads)
    directory = b""
    data = b""
    for size, png in payloads:
        dim = 0 if size >= 256 else size
        directory += struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32,
                                 len(png), offset)
        offset += len(png)
        data += png
    with open(path, "wb") as f:
        f.write(header + directory + data)


def main() -> None:
    os.makedirs(OUT, exist_ok=True)
    base = draw(512)
    base.save(os.path.join(OUT, "icon.png"))
    # 32px is the taskbar/list size, so it comes from the small master.
    icon_small_master().resize((32, 32), Image.LANCZOS).save(
        os.path.join(OUT, "32x32.png"))
    base.resize((128, 128), Image.LANCZOS).save(os.path.join(OUT, "128x128.png"))
    base.resize((256, 256), Image.LANCZOS).save(os.path.join(OUT, "128x128@2x.png"))
    # Every size the Windows shell asks for, each rendered from the right
    # master rather than from one bitmap: 16-48 from the small master (the
    # detailed one turns to mush that small), 64-256 from the detailed one.
    # Pillow's ICO writer can only scale the image it is given, so the file is
    # assembled here, one PNG frame per size.
    write_ico(
        os.path.join(OUT, "icon.ico"),
        [(16, icon_small_master()), (24, icon_small_master()),
         (32, icon_small_master()), (48, icon_small_master()),
         (64, icon_master()), (128, icon_master()), (256, icon_master())],
    )
    for color in COLORS:
        # Crimson (default) logo is the isolated transparent gem, no tile;
        # other colours keep their tile artwork in the picker.
        g = isolated_gem() if color == "crimson" else gem(color)
        g.thumbnail((128, 128), Image.LANCZOS)
        g.save(os.path.join(SRC, f"logo-{color}.png"))
    g = isolated_gem()
    g.thumbnail((128, 128), Image.LANCZOS)
    g.save(os.path.join(SRC, "logo.png"))
    print("icons written to", os.path.abspath(OUT))


if __name__ == "__main__":
    main()
