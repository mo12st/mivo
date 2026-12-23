#!/usr/bin/env python3
"""Ingest English title wordmarks for the catalogue, one asset per work.

Source: metahub (Stremio's image CDN), keyed on the IMDb id, no key.
`https://images.metahub.space/logo/small/{tt}/img`

LICENSING, IN PLAIN WORDS, BECAUSE THIS WILL BE FORGOTTEN OTHERWISE:
metahub is an aggregator CDN with no published terms. The files it serves
are contributed artwork from community databases (TMDB, Fanart.tv,
TheTVDB) and the marks themselves belong to the rights holders. Reading
them from this host is fine for this app; redistributing them, or
shipping them inside a paid product, is a licensing question that this
note does not answer. It is a note, not a blocker: the app already takes
its posters and stills from the same host.

What this writes, per work:
  assets/logos/<tt>.png    trimmed to the alpha bounding box, PNG with
                           alpha, height 128, width capped at 384
  assets/logos/index.json  width, height, aspect, mean opaque luminance,
                           whether that luminance makes it dark, bytes,
                           source url, fetch date
  assets/logos/index.json  rejected: { tt: reason } for everything that
                           could not be used, so "why has this work no
                           wordmark" is a line and not an investigation.

Cached: a work already in the index with its file present is skipped
unless --force. Nothing here runs at render time; the app reads the index.

Usage:
  python3 scripts/ingest-logos.py [--works assets/logos/works.json]
                                  [--out assets/logos] [--force] [--limit N]
"""
import argparse
import io
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone

from PIL import Image

UA = "MivoDesktop/1.8 (https://github.com/mo12st/mivo)"
HOST = "https://images.metahub.space/logo/small/{}/img"
HEIGHT = 256        # every asset is normalised to this height: the design
                    # slot is 92 CSS px, which is 184 device px on a 2x
                    # display, so 128 was already soft and 256 is the
                    # honest number.
MAX_WIDTH = 768     # ...unless that would make it wider than this
DARK_BELOW = 70     # mean opaque luminance under this vanishes on the ground
CONTRAST_BELOW = 3.0  # WCAG contrast of the mark's dominant colour against
                      # the page ground; under 3:1 it reads as a smudge.
GROUND = (0x10, 0x10, 0x12)  # --bg


def fetch(url, timeout=25):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, r.read()


def _linear(channel):
    c = channel / 255.0
    return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4


def relative_luminance(rgb):
    r, g, b = rgb
    return 0.2126 * _linear(r) + 0.7152 * _linear(g) + 0.0722 * _linear(b)


def contrast_ratio(a, b):
    la, lb = relative_luminance(a), relative_luminance(b)
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)


def dominant_colour(im):
    """The colour a viewer reads the mark as.

    Mean luminance alone is the wrong measurement: a black mark and a dark
    orange one can carry the same number and only one of them disappears.
    So the mark's own colour is found by bucketing the opaque pixels
    coarsely and taking the biggest bucket's mean, then its WCAG contrast
    against the page ground decides whether the page has to lift it.
    """
    buckets = {}
    px = im.convert("RGBA")
    pixels = (px.get_flattened_data() if hasattr(px, "get_flattened_data")
              else px.getdata())
    for r, g, b, a in pixels:
        if a <= 200:
            continue
        k = (r >> 4, g >> 4, b >> 4)
        acc = buckets.get(k)
        if acc is None:
            buckets[k] = [1, r, g, b]
        else:
            acc[0] += 1
            acc[1] += r
            acc[2] += g
            acc[3] += b
    if not buckets:
        return None
    n, r, g, b = max(buckets.values(), key=lambda v: v[0])
    return (round(r / n), round(g / n), round(b / n))


def luminance(im):
    """Mean Rec.709 luminance over pixels that are actually opaque."""
    px = im.convert("RGBA")
    total = 0.0
    n = 0
    pixels = (px.get_flattened_data() if hasattr(px, "get_flattened_data")
              else px.getdata())
    for r, g, b, a in pixels:
        if a <= 200:
            continue
        total += 0.2126 * r + 0.7152 * g + 0.0722 * b
        n += 1
    return (total / n) if n else None


def ingest_one(tt, out_dir):
    url = HOST.format(tt)
    try:
        status, body = fetch(url)
    except urllib.error.HTTPError as e:
        return None, ("no-logo-404" if e.code == 404 else f"no-logo-http-{e.code}")
    except Exception as e:  # network, timeout
        return None, f"no-logo-{type(e).__name__.lower()}"
    if not body:
        return None, "no-logo-empty"
    try:
        im = Image.open(io.BytesIO(body)).convert("RGBA")
    except Exception:
        return None, "decode"
    bbox = im.split()[-1].getbbox()
    if not bbox:
        return None, "empty-alpha"
    im = im.crop(bbox)
    w, h = im.size
    if w < 20 or h < 20:
        return None, "too-small"
    scale = min(HEIGHT / float(h), MAX_WIDTH / float(w))
    size = (max(1, round(w * scale)), max(1, round(h * scale)))
    if size != (w, h):
        im = im.resize(size, Image.LANCZOS)
    lum = luminance(im)
    dom = dominant_colour(im)
    if lum is None or dom is None:
        return None, "empty-alpha"
    contrast = contrast_ratio(dom, GROUND)
    path = os.path.join(out_dir, f"{tt}.png")
    im.save(path, "PNG", optimize=True)
    return {
        "file": f"{tt}.png",
        "w": im.size[0],
        "h": im.size[1],
        "aspect": round(im.size[0] / float(im.size[1]), 3),
        "luminance": round(lum),
        "dark": lum < DARK_BELOW,
        "dominant": "#%02x%02x%02x" % dom,
        "contrast": round(contrast, 2),
        "low_contrast": contrast < CONTRAST_BELOW,
        "lift": (lum < DARK_BELOW) or (contrast < CONTRAST_BELOW),
        "bytes": os.path.getsize(path),
        "source": url,
        "fetched_at": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
    }, None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--works", default="assets/logos/works.json")
    ap.add_argument("--out", default="assets/logos")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()

    works = json.load(open(args.works, encoding="utf-8"))
    works = works.get("works", works)
    os.makedirs(args.out, exist_ok=True)
    index_path = os.path.join(args.out, "index.json")
    index = {"height": HEIGHT, "max_width": MAX_WIDTH, "dark_below": DARK_BELOW,
             "contrast_below": CONTRAST_BELOW, "ground": "#%02x%02x%02x" % GROUND,
             "entries": {}, "rejected": {}}
    if os.path.exists(index_path):
        try:
            index = json.load(open(index_path, encoding="utf-8"))
            index.setdefault("entries", {})
            index.setdefault("rejected", {})
        except Exception:
            pass

    # The contract lives at the top of the file, not in whatever an older
    # index happened to record.
    index["height"] = HEIGHT
    index["max_width"] = MAX_WIDTH
    index["dark_below"] = DARK_BELOW
    index["contrast_below"] = CONTRAST_BELOW
    index["ground"] = "#%02x%02x%02x" % GROUND

    todo = works[: args.limit] if args.limit else works
    added = skipped = 0
    reasons = {}
    for w in todo:
        tt = w["id"] if isinstance(w, dict) else w
        have = index["entries"].get(tt)
        if have and not args.force and os.path.exists(os.path.join(args.out, have["file"])):
            skipped += 1
            continue
        rec, why = ingest_one(tt, args.out)
        if rec:
            index["entries"][tt] = rec
            index["rejected"].pop(tt, None)
            added += 1
        else:
            index["rejected"][tt] = why
            reasons[why] = reasons.get(why, 0) + 1
    index["generated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    index["entries"] = dict(sorted(index["entries"].items()))
    index["rejected"] = dict(sorted(index["rejected"].items()))
    json.dump(index, open(index_path, "w", encoding="utf-8"), indent=1, ensure_ascii=False)

    total = len(index["entries"]) + len(index["rejected"])
    print(f"ingested={added} cached={skipped} "
          f"with-logo={len(index['entries'])} without={len(index['rejected'])} "
          f"of={total}")
    if reasons:
        print("rejected:", ", ".join(f"{k}={v}" for k, v in sorted(reasons.items())))
    dark = sum(1 for e in index["entries"].values() if e.get("dark"))
    lowc = sum(1 for e in index["entries"].values() if e.get("low_contrast"))
    lift = sum(1 for e in index["entries"].values() if e.get("lift"))
    print(f"dark by luminance (<{DARK_BELOW}): {dark}; "
          f"low contrast (<{CONTRAST_BELOW}:1 vs {index['ground']}): {lowc}; "
          f"need lifting (either): {lift} of {len(index['entries'])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
