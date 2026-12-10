"""Рисует иконку приложения (бумажный квадрат, чернильная паутина) и сохраняет icon.ico.
Без сторонних библиотек: растеризация вручную, PNG-кадры внутри ICO."""
import math
import os
import struct
import zlib

PAPER = (235, 230, 218)
INK = (31, 29, 26)
OWNED = (45, 106, 74)
SHARED = (42, 76, 119)
TEMP = (168, 102, 26)
REG = (139, 44, 57)

CENTER = (0.5, 0.5)
OUTER = [((0.2, 0.22), OWNED), ((0.8, 0.19), SHARED), ((0.83, 0.76), TEMP), ((0.19, 0.8), REG), ((0.52, 0.88), INK)]


def seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def color_at(x, y):
    border = 0.045
    if x < border or y < border or x > 1 - border or y > 1 - border:
        return INK
    c = PAPER
    for (ox, oy), _ in OUTER:
        if seg_dist(x, y, CENTER[0], CENTER[1], ox, oy) < 0.022:
            c = INK
    for (ox, oy), col in OUTER:
        if abs(x - ox) < 0.065 and abs(y - oy) < 0.065:
            c = col
    if abs(x - 0.5) < 0.125 and abs(y - 0.5) < 0.125:
        c = INK
    return c


def render(size):
    ss = 4 if size <= 64 else 2
    rows = []
    for j in range(size):
        row = bytearray([0])
        for i in range(size):
            r = g = b = 0
            for sj in range(ss):
                for si in range(ss):
                    c = color_at((i + (si + .5) / ss) / size, (j + (sj + .5) / ss) / size)
                    r += c[0]; g += c[1]; b += c[2]
            n = ss * ss
            row += bytes((r // n, g // n, b // n, 255))
        rows.append(bytes(row))
    raw = b"".join(rows)

    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def main():
    sizes = [16, 24, 32, 48, 64, 256]
    imgs = [render(s) for s in sizes]
    out = struct.pack("<HHH", 0, 1, len(sizes))
    offset = 6 + 16 * len(sizes)
    for s, data in zip(sizes, imgs):
        out += struct.pack("<BBBBHHII", s % 256, s % 256, 0, 0, 1, 32, len(data), offset)
        offset += len(data)
    out += b"".join(imgs)
    here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, "icon.ico"), "wb") as f:
        f.write(out)
    with open(os.path.join(here, "icon_preview.png"), "wb") as f:
        f.write(imgs[-1])
    print("icon.ico ok")


if __name__ == "__main__":
    main()
