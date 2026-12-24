"""Draw the Edge Engine app icons (the wordmark: a price line stepping up) as PNGs.

numpy for the maths, zlib for the PNG. 4x supersampling for smooth edges.

usage: uv run python scripts/make_icons.py [output folder]
(default: src/edge_engine/web/static)
"""

import struct
import sys
import zlib
from pathlib import Path

import numpy as np

AMBER = (0xF2, 0xA9, 0x3B)
INK = (0x1B, 0x24, 0x30)
# The wordmark's line in its 26-unit box.
POINTS = [(5, 18), (10, 18), (13, 12), (16, 15), (21, 6)]


def seg_dist(px, py, a, b):
    ax, ay = a
    bx, by = b
    dx, dy = bx - ax, by - ay
    t = np.clip(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0, 1)
    return np.hypot(px - (ax + t * dx), py - (ay + t * dy))


def draw(size, rounded, glyph_share):
    ss = 4
    n = size * ss
    c = (np.arange(n) + 0.5) / ss  # pixel centres in output units
    px, py = np.meshgrid(c, c)
    # background shape
    if rounded:
        r = 0.22 * size
        qx = np.clip(px, r, size - r)
        qy = np.clip(py, r, size - r)
        bg = (np.hypot(px - qx, py - qy) <= r).astype(float)
    else:
        bg = np.ones_like(px)
    # the line: map the 16x12 glyph box (centre 13, 12) onto glyph_share of the icon
    k = glyph_share * size / 16
    pts = [((x - 13) * k + size / 2, (y - 12) * k + size / 2 + 0.02 * size) for x, y in POINTS]
    d = np.min([seg_dist(px, py, pts[i], pts[i + 1]) for i in range(len(pts) - 1)], axis=0)
    line = (d <= 2.2 * k / 2).astype(float) * bg

    # downsample
    def down(a):
        return a.reshape(size, ss, size, ss).mean(axis=(1, 3))

    bg, line = down(bg), down(line)
    rgb = np.zeros((size, size, 3))
    for i in range(3):
        rgb[..., i] = AMBER[i] * (1 - line) + INK[i] * line
    # straight alpha: colour where the background is, alpha from its coverage
    rgba = np.dstack([rgb, bg * 255]).round().clip(0, 255).astype(np.uint8)
    return rgba


def png(rgba):
    h, w, _ = rgba.shape
    raw = b"".join(b"\x00" + rgba[y].tobytes() for y in range(h))

    def chunk(tag, data):
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )


out = (
    Path(sys.argv[1])
    if len(sys.argv) > 1
    else Path(__file__).resolve().parents[1] / "src/edge_engine/web/static"
)
for name, size, rounded, share in [
    ("icon-192.png", 192, True, 0.62),
    ("icon-512.png", 512, True, 0.62),
    ("icon-maskable-512.png", 512, False, 0.5),  # mark inside the central safe zone
    ("apple-touch-icon.png", 180, False, 0.58),  # iOS rounds the corners itself
]:
    (out / name).write_bytes(png(draw(size, rounded, share)))
    print(name, (out / name).stat().st_size)
