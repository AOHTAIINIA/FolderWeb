"""Генерирует круглую иконку FolderWeb (icon.ico + icon_preview.png) без сторонних библиотек."""
import math
import os
import struct
import zlib

PAPER = (235, 230, 218)
RING = (188, 178, 160)
INK = (31, 29, 26)
NODES = [
    (-136, 0.30, 0.072, (45, 106, 74)),   # owned
    (-38, 0.30, 0.068, (42, 76, 119)),    # shared
    (36, 0.30, 0.064, (168, 102, 26)),    # temp
    (102, 0.30, 0.056, (75, 71, 64)),     # process
    (158, 0.30, 0.062, (139, 44, 57)),    # registry
]
PTS = [
    (0.5 + dist * math.cos(math.radians(deg)), 0.5 + dist * math.sin(math.radians(deg)), r, col)
    for deg, dist, r, col in NODES
]


def seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def over(bg, fg_rgb, cov):
    if cov <= 0.0:
        return bg
    if cov >= 1.0:
        return (fg_rgb[0], fg_rgb[1], fg_rgb[2], 1.0)
    br, bgc, bb, ba = bg
    oa = cov + ba * (1.0 - cov)
    if oa <= 0.0:
        return (0.0, 0.0, 0.0, 0.0)
    return (
        (fg_rgb[0] * cov + br * ba * (1.0 - cov)) / oa,
        (fg_rgb[1] * cov + bgc * ba * (1.0 - cov)) / oa,
        (fg_rgb[2] * cov + bb * ba * (1.0 - cov)) / oa,
        oa,
    )


def cov_lte(dist, radius, aa):
    return max(0.0, min(1.0, (radius - dist) / aa + 0.5))


def sample(x, y, aa, small):
    dc = math.hypot(x - 0.5, y - 0.5)
    outer_r = 0.475
    border_w = 0.048 if small else 0.034
    orbit_r = 0.30
    orbit_w = 0.022 if small else 0.014
    spoke_w = 0.028 if small else 0.017
    gap = 0.024 if small else 0.020
    hub_r = 0.118 if small else 0.106

    outer_cov = cov_lte(dc, outer_r, aa)
    if outer_cov <= 0.0:
        return (0.0, 0.0, 0.0, 0.0)

    # Тёплый бумажный диск
    px = (float(PAPER[0]), float(PAPER[1]), float(PAPER[2]), outer_cov)
    # Внутреннее тонкое орбитальное кольцо (сеть связей)
    px = over(px, RING, cov_lte(abs(dc - orbit_r), orbit_w, aa) * outer_cov)
    # Второе лёгкое малое кольцо ближе к центру (только на крупных размерах)
    if not small:
        px = over(px, RING, cov_lte(abs(dc - 0.19), 0.008, aa) * outer_cov * 0.65)
    # Радиальные связи от центра к узлам
    d_spoke = min(seg_dist(x, y, 0.5, 0.5, nx, ny) for nx, ny, _, _ in PTS)
    px = over(px, INK, cov_lte(d_spoke, spoke_w, aa) * outer_cov)
    # Узлы на орбите с аккуратным бумажным зазором
    scale = 1.18 if small else 1.0
    for nx, ny, nr, col in PTS:
        dn = math.hypot(x - nx, y - ny)
        r = nr * scale
        px = over(px, PAPER, cov_lte(dn, r + gap, aa) * outer_cov)
        px = over(px, col, cov_lte(dn, r, aa) * outer_cov)
    # Центральный узел (кольцо с бумажной точкой)
    px = over(px, PAPER, cov_lte(dc, hub_r + gap, aa) * outer_cov)
    px = over(px, INK, cov_lte(dc, hub_r, aa) * outer_cov)
    px = over(px, PAPER, cov_lte(dc, hub_r * 0.36, aa) * outer_cov)
    # Внешний чернильный ободок
    border_cov = (1.0 - cov_lte(dc, outer_r - border_w, aa)) * outer_cov
    px = over(px, INK, border_cov)
    return px


def render_pixels(size):
    aa = 1.15 / size
    small = size <= 24
    out = bytearray()
    for j in range(size):
        y = (j + 0.5) / size
        for i in range(size):
            x = (i + 0.5) / size
            r, g, b, a = sample(x, y, aa, small)
            out.extend((int(round(r)), int(round(g)), int(round(b)), int(round(a * 255))))
    return out


def encode_png(size, rgba):
    stride = size * 4
    rows = bytearray()
    for j in range(size):
        rows.append(0)
        rows.extend(rgba[j * stride:(j + 1) * stride])

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(rows), 9)) + chunk(b"IEND", b"")


def encode_bmp_dib(size, rgba):
    """Классический 32-bit BGRA bottom-up DIB + 1-bit AND-маска для совместимости с Windows Shell."""
    hdr = struct.pack("<IIIHHIIIIII", 40, size, size * 2, 1, 32, 0, size * size * 4, 0, 0, 0, 0)
    xor = bytearray()
    and_row_bytes = ((size + 31) // 32) * 4
    and_mask = bytearray()
    for j in range(size - 1, -1, -1):
        row = bytearray(and_row_bytes)
        base = j * size * 4
        for i in range(size):
            r, g, b, a = rgba[base + i * 4:base + i * 4 + 4]
            xor.extend((b, g, r, a))
            if a < 128:
                row[i // 8] |= 1 << (7 - (i % 8))
        and_mask.extend(row)
    return hdr + bytes(xor) + bytes(and_mask)


def main():
    sizes = [16, 24, 32, 48, 64, 128, 256]
    imgs = []
    preview_png = None
    for s in sizes:
        rgba = render_pixels(s)
        if s >= 128:
            data = encode_png(s, rgba)
            if s == 256:
                preview_png = data
        else:
            data = encode_bmp_dib(s, rgba)
        imgs.append(data)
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
        f.write(preview_png)
    print("icon.ico ok (BMP 16-64 + PNG 128-256)")


if __name__ == "__main__":
    main()
