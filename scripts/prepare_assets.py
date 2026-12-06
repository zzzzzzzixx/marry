#!/usr/bin/env python3
"""Prepare the local image assets for the wedding invitation.

Source photographs and the 1893 watercolour live in ../../_assets-src
(outside the published site, see CREDITS.md).  The script is intentionally
dependency-light: Pillow + numpy only.

Run from the project root:

    python scripts/prepare_assets.py
"""

from __future__ import annotations

import math
import os
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT.parent / "_assets-src"
OUT = ROOT / "assets" / "img"
OUT.mkdir(parents=True, exist_ok=True)

RNG = np.random.default_rng(20270703)


# --------------------------------------------------------------------------
# small image helpers
# --------------------------------------------------------------------------
def load(name: str) -> Image.Image:
    return Image.open(SRC / name).convert("RGB")


def fit(im: Image.Image, size: tuple[int, int], focus: tuple[float, float] = (0.5, 0.5)) -> Image.Image:
    """Cover-crop around a focal point, then resize."""
    w, h = im.size
    tw, th = size
    scale = max(tw / w, th / h)
    nw, nh = round(w * scale), round(h * scale)
    im = im.resize((nw, nh), Image.LANCZOS)
    left = round((nw - tw) * focus[0])
    top = round((nh - th) * focus[1])
    return im.crop((left, top, left + tw, top + th))


def gradient_map(gray: Image.Image, stops: list[tuple[float, tuple[int, int, int]]]) -> Image.Image:
    arr = np.asarray(gray, dtype=np.float32) / 255.0
    out = np.zeros((*arr.shape, 3), dtype=np.float32)
    for (p0, c0), (p1, c1) in zip(stops, stops[1:]):
        mask = (arr >= p0) & (arr <= p1)
        t = (arr[mask] - p0) / max(p1 - p0, 1e-6)
        for k in range(3):
            out[..., k][mask] = c0[k] * (1 - t) + c1[k] * t
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))


def duotone(im: Image.Image, stops, colour_mix: float = 0.15, lighten: float = 0.0, contrast: float = 1.04) -> Image.Image:
    gray = ImageEnhance.Contrast(ImageOps.grayscale(im)).enhance(contrast)
    duo = gradient_map(gray, stops)
    colour = ImageEnhance.Color(im).enhance(0.65)
    out = Image.blend(duo, colour, colour_mix)
    if lighten:
        out = Image.blend(out, Image.new("RGB", out.size, (250, 246, 238)), lighten)
    return out


def grain(im: Image.Image, amount: float = 5.5) -> Image.Image:
    arr = np.asarray(im).astype(np.float32)
    noise = RNG.normal(0, amount, arr.shape[:2])[..., None]
    arr = np.clip(arr + noise, 0, 255).astype(np.uint8)
    return Image.fromarray(arr)


def split_tone_bw(im: Image.Image, shadow=(28, 40, 46), light=(247, 241, 230)) -> Image.Image:
    return gradient_map(ImageOps.grayscale(im), [(0.0, shadow), (0.55, (120, 128, 130)), (1.0, light)])


def save(im: Image.Image, name: str, quality: int = 86) -> None:
    path = OUT / name
    im.save(path, "JPEG", quality=quality, optimize=True, progressive=True)
    print(f"  {name:24s} {im.size[0]}x{im.size[1]}  {path.stat().st_size // 1024} kB")


BLUE = [
    (0.0, (38, 58, 70)),
    (0.32, (84, 115, 133)),
    (0.62, (160, 190, 204)),
    (0.84, (214, 229, 235)),
    (1.0, (250, 246, 237)),
]
TEAL = [
    (0.0, (30, 53, 61)),
    (0.35, (70, 105, 117)),
    (0.7, (145, 180, 191)),
    (1.0, (246, 243, 233)),
]


# --------------------------------------------------------------------------
# photographs
# --------------------------------------------------------------------------
def photographs() -> None:
    print("Photographs:")

    hero = duotone(load("candidates/02.jpg"), BLUE, colour_mix=0.16, lighten=0.02, contrast=1.02)
    hero = fit(hero, (2000, 1125), focus=(0.5, 0.52))
    hero = hero.filter(ImageFilter.GaussianBlur(0.35))
    save(grain(hero, 4.0), "hero.jpg", 80)

    venue = duotone(load("candidates/00.jpg"), BLUE, colour_mix=0.14, lighten=0.03)
    venue = fit(venue, (1300, 975), focus=(0.5, 0.45))
    save(grain(venue, 4.0), "venue.jpg", 82)

    postcard = duotone(load("opera-1893.jpg"), BLUE, colour_mix=0.22, lighten=0.02, contrast=1.03)
    postcard = fit(postcard, (1000, 1418), focus=(0.5, 0.5))
    save(grain(postcard, 5.0), "postcard.jpg", 84)

    hands = load("candidates/11.jpg")
    hands = fit(hands, (900, 1125), focus=(0.52, 0.5))
    hands = split_tone_bw(hands, shadow=(35, 45, 50), light=(248, 243, 233))
    hands = ImageEnhance.Contrast(hands).enhance(1.06)
    save(grain(hands, 4.0), "polaroid-hands.jpg", 82)

    table = load("candidates/12.jpg")
    table = fit(table, (900, 900), focus=(0.55, 0.55))
    table = split_tone_bw(table, shadow=(38, 48, 52), light=(250, 244, 232))
    table = ImageEnhance.Contrast(table).enhance(1.03)
    save(grain(table, 4.0), "polaroid-table.jpg", 82)

    lilac = load("candidates/09.jpg")
    lilac = ImageEnhance.Color(lilac).enhance(0.68)
    lilac = fit(lilac, (600, 750), focus=(0.5, 0.45))
    save(lilac, "polaroid-lilac.jpg", 84)

    # Open Graph image: a quiet crop of the hero with a cream paper panel.
    og = fit(duotone(load("candidates/02.jpg"), BLUE, 0.1, 0.04), (1200, 630), focus=(0.5, 0.45))
    paper = Image.new("RGBA", (760, 300), (250, 246, 238, 224))
    og = og.convert("RGBA")
    og.alpha_composite(paper, ((1200 - 760) // 2, (630 - 300) // 2))
    draw = ImageDraw.Draw(og)
    try:
        serif = ImageFont.truetype(r"C:\Windows\Fonts\georgia.ttf", 58)
        small = ImageFont.truetype(r"C:\Windows\Fonts\georgia.ttf", 24)
    except OSError:
        serif = ImageFont.load_default()
        small = ImageFont.load_default()
    for text, font, yy in (
        ("Илья & Анастасия", serif, 250),
        ("3 ИЮЛЯ 2027 · МОСКВА", small, 340),
    ):
        box = draw.textbbox((0, 0), text, font=font)
        draw.text(((1200 - (box[2] - box[0])) / 2, yy), text, font=font, fill=(47, 74, 88))
    og.convert("RGB").save(OUT / "og.jpg", "JPEG", quality=84, optimize=True)
    print("  og.jpg                   1200x630")


# --------------------------------------------------------------------------
# paper texture
# --------------------------------------------------------------------------
def paper_texture() -> None:
    print("Texture:")
    size = 320
    base = RNG.normal(0, 5.5, (size, size))
    # fine fibres
    fibres = np.zeros((size, size))
    for _ in range(150):
        y = RNG.integers(0, size)
        x = RNG.integers(0, size)
        length = RNG.integers(12, 70)
        alpha = RNG.uniform(0.25, 1.0)
        yy = np.arange(y, min(y + 1, size))
        xx = np.arange(x, min(x + length, size))
        if len(xx):
            fibres[yy[0], xx] += alpha * RNG.normal(0, 2.2, len(xx))
    arr = 244 + base + fibres
    arr = np.clip(arr, 225, 255).astype(np.uint8)
    im = Image.fromarray(arr, "L").filter(ImageFilter.GaussianBlur(0.35))
    im.save(OUT / "paper.png", optimize=True)
    print("  paper.png                320x320 tileable")


# --------------------------------------------------------------------------
# SVG lace & botanicals
# --------------------------------------------------------------------------
def write_svg(name: str, body: str) -> None:
    (OUT / name).write_text(body, encoding="utf-8")
    print(f"  {name}")


def lace_band() -> None:
    width, height = 600, 56
    step = 25
    top = 24
    band_h = 26
    scallops = " ".join(f"a {step/2:.1f} {step/2:.1f} 0 0 1 {step} 0" for _ in range(width // step))
    holes = "\n".join(
        f'      <circle cx="{x}" cy="{top + band_h - 7}" r="2.2"/>'
        for x in range(step // 2, width, step)
    )
    dots = "\n".join(
        f'      <circle cx="{x}" cy="{top + 5}" r="1.1" fill="#8FB0C2" opacity=".55"/>'
        for x in range(step // 2, width, step)
    )
    body = f'''<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}" preserveAspectRatio="none" fill="none">
  <defs>
    <mask id="holes">
      <rect width="{width}" height="{height}" fill="#fff"/>
      <g fill="#000">
{holes}
      </g>
    </mask>
    <linearGradient id="lace" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fffdf7"/>
      <stop offset="1" stop-color="#f2f7f8"/>
    </linearGradient>
  </defs>
  <g mask="url(#holes)">
    <path d="M0 {top} {scallops} L{width} {top + band_h} L0 {top + band_h} Z" fill="url(#lace)" opacity=".97"/>
    <path d="M0 {top + 4} {scallops}" stroke="#b9cfda" stroke-width=".8" opacity=".65"/>
    <path d="M0 {top + band_h - 3} H{width}" stroke="#c3d6df" stroke-width=".7" opacity=".5"/>
  </g>
  <g fill="#8FB0C2">
{dots}
  </g>
</svg>
'''
    write_svg("lace-band.svg", body)


def oval_frame() -> None:
    w, h = 900, 1120
    cx, cy = 450, 560
    rx, ry = 352, 462
    band = 30
    beads = 46
    circles = []
    for i in range(beads):
        a = 2 * math.pi * i / beads
        x = cx + (rx + band / 2) * math.cos(a)
        y = cy + (ry + band / 2) * math.sin(a)
        r = 19 + 2.5 * math.sin(a * 5)
        circles.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r:.1f}"/>')
    holes = []
    for i in range(beads):
        a = 2 * math.pi * (i + 0.5) / beads
        x = cx + (rx + band * 0.55) * math.cos(a)
        y = cy + (ry + band * 0.55) * math.sin(a)
        holes.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="2.4"/>')
    # floral crest at the top
    def flower(x, y, scale=1.0, rot=0.0):
        petals = []
        for k in range(5):
            ang = 90 + k * 72 + rot
            petals.append(
                f'<ellipse cx="0" cy="-11" rx="6.4" ry="12.6" transform="rotate({ang:.1f})" '
                f'fill="#fffdf8" stroke="#a9c1cf" stroke-width=".9"/>'
            )
        core = '<circle cx="0" cy="0" r="4.2" fill="#dce9ee" stroke="#a9c1cf" stroke-width=".8"/>'
        return (
            f'<g transform="translate({x} {y}) scale({scale}) rotate({rot})">'
            + "".join(petals)
            + core
            + "</g>"
        )

    def leaf(x, y, rot=0, scale=1):
        return (
            f'<g transform="translate({x} {y}) rotate({rot}) scale({scale})">'
            '<path d="M0 0 C 12 -16 33 -21 49 -14 C 38 4 19 12 0 0 Z" '
            'fill="#fffdf8" stroke="#a9c1cf" stroke-width=".9"/>'
            '<path d="M4 -2 C 18 -6 31 -9 43 -12" stroke="#b7cbd6" stroke-width=".7"/>'
            "</g>"
        )

    crest = (
        flower(450, 64, 1.15)
        + flower(396, 78, 0.8, -18)
        + flower(504, 78, 0.8, 18)
        + leaf(352, 96, -28, 0.85)
        + leaf(548, 96, 208, 0.85)
        + leaf(408, 106, 160, 0.7)
        + leaf(492, 106, 20, 0.7)
    )
    bottom = (
        flower(450, 1058, 0.95)
        + leaf(388, 1042, -150, 0.75)
        + leaf(512, 1042, 330, 0.75)
    )
    side_left = flower(74, 560, 0.72) + leaf(94, 612, 30, 0.7) + leaf(94, 508, -30, 0.7)
    side_right = flower(826, 560, 0.72) + leaf(806, 612, 150, 0.7) + leaf(806, 508, 210, 0.7)

    body = f'''<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}" preserveAspectRatio="none" fill="none">
  <defs>
    <mask id="band">
      <rect width="{w}" height="{h}" fill="#000"/>
      <ellipse cx="{cx}" cy="{cy}" rx="{rx + band + 22}" ry="{ry + band + 22}" fill="#fff"/>
      <ellipse cx="{cx}" cy="{cy}" rx="{rx}" ry="{ry}" fill="#000"/>
      <g fill="#000">
        {"".join(holes)}
      </g>
    </mask>
    <linearGradient id="lacefill" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fffef9"/>
      <stop offset=".55" stop-color="#f7fbfb"/>
      <stop offset="1" stop-color="#eef5f6"/>
    </linearGradient>
  </defs>
  <g mask="url(#band)">
    <ellipse cx="{cx}" cy="{cy}" rx="{rx + band + 22}" ry="{ry + band + 22}" fill="url(#lacefill)"/>
    <g fill="url(#lacefill)">
      {"".join(circles)}
    </g>
  </g>
  <ellipse cx="{cx}" cy="{cy}" rx="{rx + 1}" ry="{ry + 1}" stroke="#b5ccd8" stroke-width="1" opacity=".65"/>
  <ellipse cx="{cx}" cy="{cy}" rx="{rx + band + 21}" ry="{ry + band + 21}" stroke="#c8dae2" stroke-width=".8" opacity=".55"/>
  {crest}
  {bottom}
  {side_left}
  {side_right}
</svg>
'''
    write_svg("lace-oval.svg", body)


def botanical() -> None:
    w, h = 360, 620
    leaves = []
    for i in range(7):
        y = 150 + i * 55
        side = -1 if i % 2 == 0 else 1
        x = 180 + side * (10 + i * 2)
        rot = 35 * side
        leaves.append(
            f'<path d="M{x} {y} C {x + side*18} {y-12}, {x + side*44} {y-10}, {x + side*54} {y+4} '
            f'C {x + side*34} {y+18}, {x + side*14} {y+16}, {x} {y} Z" '
            f'fill="none" stroke="#6f97ac" stroke-width="1.05" opacity=".72"/>'
        )
        leaves.append(
            f'<path d="M{x} {y} C {x + side*20} {y-2}, {x + side*36} {y+2}, {x + side*50} {y+5}" '
            f'stroke="#6f97ac" stroke-width=".7" opacity=".5"/>'
        )
    flowers = []
    for i in range(11):
        a = 2 * math.pi * i / 11
        fx = 180 + math.cos(a) * (18 + (i % 3) * 7)
        fy = 92 + math.sin(a) * (14 + (i % 2) * 8)
        flowers.append(
            f'<g transform="translate({fx:.1f} {fy:.1f})">'
            '<circle r="2.2" fill="none" stroke="#6f97ac" stroke-width=".8" opacity=".75"/>'
            '<circle r="7" fill="none" stroke="#6f97ac" stroke-width=".55" opacity=".4"/>'
            "</g>"
        )
    body = f'''<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}" fill="none">
  <g stroke="#6f97ac" stroke-width="1" opacity=".7" fill="none">
    <path d="M180 600 C 170 500, 194 410, 180 320 C 170 250, 186 178, 180 120"/>
    <path d="M180 430 C 150 422, 124 430, 104 452"/>
    <path d="M180 360 C 214 350, 240 358, 260 380"/>
    <path d="M180 260 C 148 250, 126 258, 108 278"/>
    <path d="M180 200 C 210 190, 230 196, 248 214"/>
  </g>
  {"".join(leaves)}
  <g>
    {"".join(flowers)}
    <circle cx="180" cy="92" r="3.2" fill="#6f97ac" opacity=".6"/>
  </g>
</svg>
'''
    write_svg("botanical-spray.svg", body)


def ornament() -> None:
    body = '''<svg xmlns="http://www.w3.org/2000/svg" width="420" height="90" viewBox="0 0 420 90" fill="none">
  <g stroke="#7fa3b8" stroke-width="1.1" opacity=".8">
    <circle cx="186" cy="45" r="20"/>
    <circle cx="234" cy="45" r="20"/>
    <path d="M60 45 H150" stroke-dasharray="1 5" stroke-linecap="round"/>
    <path d="M270 45 H360" stroke-dasharray="1 5" stroke-linecap="round"/>
    <path d="M206 25 l6 -7 6 7 -6 7 z" fill="#f8f4ec"/>
    <path d="M150 45 C 158 31, 172 28, 180 34 C 172 44, 162 48, 150 45 Z" fill="#f8f4ec"/>
    <path d="M270 45 C 262 31, 248 28, 240 34 C 248 44, 258 48, 270 45 Z" fill="#f8f4ec"/>
  </g>
  <g fill="#7fa3b8" opacity=".55">
    <circle cx="45" cy="45" r="1.6"/><circle cx="375" cy="45" r="1.6"/>
  </g>
</svg>
'''
    write_svg("ornament.svg", body)


def favicon() -> None:
    body = '''<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
  <circle cx="32" cy="32" r="31" fill="#5f8ba1"/>
  <circle cx="32" cy="32" r="27.5" fill="none" stroke="#f8f4ec" stroke-width="1.2" opacity=".85"/>
  <text x="32" y="39" text-anchor="middle" font-family="Georgia, serif" font-size="20" fill="#fdfaf2">И&amp;А</text>
</svg>
'''
    write_svg("favicon.svg", body)


def main() -> None:
    print(f"Sources: {SRC}")
    photographs()
    paper_texture()
    print("Ornaments:")
    lace_band()
    oval_frame()
    botanical()
    ornament()
    favicon()
    print("Done.")


if __name__ == "__main__":
    main()
