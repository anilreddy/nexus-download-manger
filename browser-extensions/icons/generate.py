#!/usr/bin/env python3
"""Draw the BloodFlow Capture toolbar icons from the emblem's own geometry.

The geometry is the desktop application's, value for value: the same 256-unit squircle (radius 56),
the same three crimson gradient stops, the same white droplet and the same crimson chevron cut out of
it. `assets/icons/rasterize.py` is the master for the *application* icon; this script is the same
drawing with four toolbar states added, because a toolbar icon has to say something the app icon does
not.

States, and why each is readable at 16 pixels:

    idle       the emblem, unchanged
    capturing  a white dot in the lower-right corner — "something is being held"
    sync       a white ring — "a connection is live", distinct from the dot even at 16px
    offline    the emblem in grey — "the daemon is not here", which colour alone can say
    error      a white cross — the one shape nobody mistakes for decoration

    python3 browser-extensions/icons/generate.py           # rewrite every tracked raster
    python3 browser-extensions/icons/generate.py --check   # verify they exist, without writing

Supersampling, not anti-aliasing libraries: every output pixel is the average of SAMPLES x SAMPLES
point tests. No image library is used, which is why this runs anywhere the repository's other asset
scripts do.
"""

from __future__ import annotations

import math
import struct
import sys
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
SAMPLES = 4

SIZES = (16, 32, 48, 128)
STATES = ("idle", "capturing", "sync", "offline", "error")

TILE_RADIUS = 56.0
TILE_STOPS = ((0.0, (0xE2, 0x3A, 0x4A)), (0.55, (0xD9, 0x2D, 0x3E)), (1.0, (0xA9, 0x1F, 0x35)))
GREY_STOPS = ((0.0, (0x6B, 0x6B, 0x76)), (0.55, (0x55, 0x55, 0x5F)), (1.0, (0x3A, 0x3A, 0x42)))
GRADIENT_FROM = (24.0, 16.0)
GRADIENT_TO = (232.0, 240.0)

DROP_TIP = (128.0, 44.0)
DROP_CENTRE = (128.0, 142.0)
DROP_RADIUS = 58.0

WHITE = (0xFF, 0xFF, 0xFF)
CHEVRON_COLOR = (0xA9, 0x1F, 0x35)
CHEVRON = ((100.0, 112.0), (128.0, 140.0), (156.0, 112.0), (156.0, 137.0), (128.0, 165.0), (100.0, 137.0))

# Where a state marker sits: the lower-right corner of the squircle, in the 256-unit space.
MARK_CENTRE = (196.0, 196.0)
MARK_RADIUS = 34.0
MARK_RING_INNER = 19.0
MARK_THICKNESS = 9.0


def gradient_color(x: float, y: float, stops=TILE_STOPS) -> tuple[int, int, int]:
    dx = GRADIENT_TO[0] - GRADIENT_FROM[0]
    dy = GRADIENT_TO[1] - GRADIENT_FROM[1]
    t = ((x - GRADIENT_FROM[0]) * dx + (y - GRADIENT_FROM[1]) * dy) / (dx * dx + dy * dy)
    t = min(1.0, max(0.0, t))
    for (start, first), (end, second) in zip(stops, stops[1:]):
        if t <= end:
            span = end - start
            k = 0.0 if span == 0 else (t - start) / span
            return tuple(round(a + (b - a) * k) for a, b in zip(first, second))
    return stops[-1][1]


def inside_tile(x: float, y: float) -> bool:
    if not (0.0 <= x <= 256.0 and 0.0 <= y <= 256.0):
        return False
    cx = min(max(x, TILE_RADIUS), 256.0 - TILE_RADIUS)
    cy = min(max(y, TILE_RADIUS), 256.0 - TILE_RADIUS)
    return (x - cx) ** 2 + (y - cy) ** 2 <= TILE_RADIUS**2


def inside_droplet(x: float, y: float) -> bool:
    if (x - DROP_CENTRE[0]) ** 2 + (y - DROP_CENTRE[1]) ** 2 <= DROP_RADIUS**2:
        return True
    span = DROP_CENTRE[1] - DROP_TIP[1]
    if y < DROP_TIP[1] or y > DROP_CENTRE[1]:
        return False
    width = DROP_RADIUS * math.sin((math.pi / 2.0) * ((y - DROP_TIP[1]) / span)) ** 0.8
    return abs(x - DROP_CENTRE[0]) <= width


def inside_polygon(x: float, y: float, points) -> bool:
    inside = False
    for i in range(len(points)):
        x1, y1 = points[i]
        x2, y2 = points[(i + 1) % len(points)]
        if (y1 > y) != (y2 > y):
            crossing = x1 + (y - y1) * (x2 - x1) / (y2 - y1)
            if x < crossing:
                inside = not inside
    return inside


def marker(state: str, x: float, y: float) -> bool:
    """Whether the state marker covers this point: a disc, a ring, or a cross."""
    dx = x - MARK_CENTRE[0]
    dy = y - MARK_CENTRE[1]
    distance = math.hypot(dx, dy)
    if state == "capturing":
        return distance <= MARK_RADIUS
    if state == "sync":
        return MARK_RING_INNER <= distance <= MARK_RADIUS
    if state == "error":
        # Two crossed bars, the same length as the disc's diameter and the same thickness as the ring.
        for angle in (math.pi / 4.0, -math.pi / 4.0):
            along = dx * math.cos(angle) + dy * math.sin(angle)
            across = -dx * math.sin(angle) + dy * math.cos(angle)
            if abs(along) <= MARK_RADIUS and abs(across) <= MARK_THICKNESS:
                return True
        return False
    return False


def sample(state: str, x: float, y: float) -> tuple[int, int, int, int]:
    if not inside_tile(x, y):
        return (0, 0, 0, 0)
    stops = GREY_STOPS if state == "offline" else TILE_STOPS
    tile = gradient_color(x, y, stops)
    if marker(state, x, y):
        r, g, b = WHITE
    elif inside_droplet(x, y) and not inside_polygon(x, y, CHEVRON):
        r, g, b = WHITE if state != "offline" else (0xF2, 0xF2, 0xF4)
    elif inside_droplet(x, y):
        r, g, b = CHEVRON_COLOR if state != "offline" else (0x3A, 0x3A, 0x42)
    else:
        r, g, b = tile
    return (r, g, b, 255)


def render(size: int, state: str):
    scale = 256.0 / size
    step = 1.0 / SAMPLES
    rows = []
    for py in range(size):
        row = []
        for px in range(size):
            r = g = b = a = 0
            for sy in range(SAMPLES):
                for sx in range(SAMPLES):
                    x = (px + (sx + 0.5) * step) * scale
                    y = (py + (sy + 0.5) * step) * scale
                    sr, sg, sb, sa = sample(state, x, y)
                    r += sr * sa
                    g += sg * sa
                    b += sb * sa
                    a += sa
            if a == 0:
                row.append((0, 0, 0, 0))
            else:
                row.append((r // a, g // a, b // a, a // (SAMPLES * SAMPLES)))
        rows.append(row)
    return rows


def chunk(kind: bytes, payload: bytes) -> bytes:
    return struct.pack(">I", len(payload)) + kind + payload + struct.pack(">I", zlib.crc32(kind + payload))


def png_bytes(rows) -> bytes:
    height = len(rows)
    width = len(rows[0])
    raw = bytearray()
    for row in rows:
        raw.append(0)
        for r, g, b, a in row:
            raw += bytes((r, g, b, a))
    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + chunk(b"IEND", b"")
    )


def main(argv: list[str]) -> int:
    check = "--check" in argv[1:]
    written = 0
    missing = []
    for state in STATES:
        for size in SIZES:
            path = HERE / f"state-{state}-{size}.png"
            if check:
                if not path.is_file():
                    missing.append(path.name)
                continue
            path.write_bytes(png_bytes(render(size, state)))
            written += 1
            print(f"wrote {path.name}")
    if check:
        if missing:
            print(f"missing: {', '.join(missing)}", file=sys.stderr)
            return 1
        print(f"ok: {len(STATES) * len(SIZES)} icons present")
        return 0
    print(f"ok: {written} icons")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
