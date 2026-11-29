#!/usr/bin/env python3
"""Generate the system-tray icons with a solid rounded background.

The tray sits on desktop panels that can be light or dark, so the app ships two
PNGs, both carrying their own plate so the mark is visible on any taskbar:

  * assets/UltronTrayOnDark.png  - light plate + dark glyph (used on dark panels)
  * assets/UltronTrayOnLight.png - dark plate + light glyph (used on light panels)

The glyph is drawn as a single flat colour (the logo's alpha used as a mask)
rather than the full grey logo, because a monochrome mark stays crisp at tray
sizes and clears the 3:1 contrast threshold against the plate in both modes.
"""
import os
import subprocess
import tempfile

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "assets")
SVG = os.path.join(ASSETS, "Ultron.svg")
SIZE = 128
PLATE_RADIUS = 30
INSET = 12
LIGHT_PLATE = (244, 242, 238, 255)
DARK_PLATE = (26, 26, 25, 255)
LIGHT_GLYPH = (247, 245, 240, 255)
DARK_GLYPH = (23, 23, 22, 255)


def render_mask(size):
    """Return the logo's alpha channel as a greyscale mask, cropped to the mark.

    The source SVG has generous margins around the emblem, so the mask is
    trimmed to the solid artwork (ignoring the faint outer glow) and then scaled
    to fill the plate. That keeps the tray mark as large as the plate allows.
    """
    out = os.path.join(tempfile.gettempdir(), "ultron-tray-logo.png")
    subprocess.run(["magick", "-background", "none", SVG, "-resize", f"{size}x{size}", out], check=True)
    logo = Image.open(out).convert("RGBA")
    mask = logo.split()[3]
    strong = mask.point(lambda a: 255 if a >= 32 else 0)
    bbox = strong.getbbox()
    if bbox:
        mask = mask.crop(bbox)
    return mask


def compose(plate_color, glyph_color, mask):
    canvas = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(canvas)
    draw.rounded_rectangle([2, 2, SIZE - 3, SIZE - 3], radius=PLATE_RADIUS, fill=plate_color)

    inner = SIZE - INSET * 2
    scale = min(inner / mask.width, inner / mask.height)
    glyph_mask = mask.resize((max(1, round(mask.width * scale)), max(1, round(mask.height * scale))), Image.LANCZOS)
    glyph = Image.new("RGBA", glyph_mask.size, glyph_color)
    glyph.putalpha(glyph_mask)
    offset = ((SIZE - glyph.width) // 2, (SIZE - glyph.height) // 2)
    canvas.alpha_composite(glyph, offset)
    return canvas


def main():
    mask = render_mask(SIZE)
    # Light plate + dark glyph for dark desktops; dark plate + light glyph for
    # light desktops.
    on_dark = compose(LIGHT_PLATE, DARK_GLYPH, mask)
    on_light = compose(DARK_PLATE, LIGHT_GLYPH, mask)
    on_dark.save(os.path.join(ASSETS, "UltronTrayOnDark.png"))
    on_light.save(os.path.join(ASSETS, "UltronTrayOnLight.png"))
    print("wrote UltronTrayOnDark.png and UltronTrayOnLight.png")


if __name__ == "__main__":
    main()
