#!/usr/bin/env python3
"""Generate the plated application icon.

`assets/Ultron.png` is line art drawn for a 512px canvas: at taskbar sizes its
hairline strokes and dark interior collapse into an unreadable smudge, and its
transparent background disappears altogether on a dark panel. The tray icons
already solved that with a plate, so the app icon gets one too:

  * assets/UltronApp.png - light rounded plate + the full-colour emblem

A light plate reads on both dark and light panels (the emblem supplies the
contrast on a light panel), so a single asset serves every desktop.
"""
import os
import subprocess
import tempfile

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "assets")
SVG = os.path.join(ASSETS, "Ultron.svg")
OUT = os.path.join(ASSETS, "UltronApp.png")

SIZE = 512
PLATE_RADIUS = 116
INSET = 62
PLATE = (243, 241, 237, 255)
EDGE = (214, 209, 201, 255)


def render_mark(size):
    """Rasterise the emblem and trim the transparent margin around it."""
    out = os.path.join(tempfile.gettempdir(), "ultron-app-mark.png")
    subprocess.run(["magick", "-background", "none", "-density", "384", SVG,
                    "-resize", f"{size}x{size}", out], check=True)
    mark = Image.open(out).convert("RGBA")
    strong = mark.split()[3].point(lambda a: 255 if a >= 24 else 0)
    bbox = strong.getbbox()
    return mark.crop(bbox) if bbox else mark


def main():
    canvas = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(canvas)
    draw.rounded_rectangle([14, 14, SIZE - 15, SIZE - 15], radius=PLATE_RADIUS,
                           fill=PLATE, outline=EDGE, width=3)

    mark = render_mark(SIZE)
    inner = SIZE - INSET * 2
    scale = min(inner / mark.width, inner / mark.height)
    mark = mark.resize((max(1, round(mark.width * scale)), max(1, round(mark.height * scale))), Image.LANCZOS)
    canvas.alpha_composite(mark, ((SIZE - mark.width) // 2, (SIZE - mark.height) // 2))
    canvas.save(OUT)
    print(f"wrote {os.path.relpath(OUT, ROOT)} ({canvas.width}x{canvas.height})")


if __name__ == "__main__":
    main()
