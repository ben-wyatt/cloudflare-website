# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow>=11"]
# ///
"""Draw the Record Club app icon: a vinyl record with a red label.

Run from the repository root with `uv run scripts/record-club-icons.py`.
It writes assets/icons/record-club-180.png (the iOS home screen icon,
opaque because iOS fills transparency with black) and
assets/icons/record-club-32.png (the browser tab icon, transparent).
Colors come from src/_data/palettes.js.
"""

from pathlib import Path

from PIL import Image, ImageDraw

PAPER = "#f0e7dc"  # amber, light surface-sunken
VINYL = "#1a1a1a"  # indigo, dark background
GROOVE = "#33302d"
LABEL = "#a23b43"  # rose, light primary
LABEL_RING = "#822d35"  # rose, light primary-strong
SUPERSAMPLE = 4
OUT = Path("assets/icons")


def circle(draw, center, radius, **style):
    x, y = center
    draw.ellipse((x - radius, y - radius, x + radius, y + radius), **style)


def record(size, disc_ratio, background):
    big = size * SUPERSAMPLE
    image = Image.new("RGBA", (big, big), background or (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    center = (big / 2, big / 2)
    disc = big * disc_ratio / 2

    circle(draw, center, disc, fill=VINYL)
    # Grooves show only where the icon is big enough to hold them.
    if size >= 64:
        width = max(1, round(big / 180))
        for fraction in (0.92, 0.84, 0.76, 0.68, 0.60, 0.52):
            circle(draw, center, disc * fraction, outline=GROOVE, width=width)

    # Two soft wedges of reflected light, as on a real record.
    sheen = Image.new("RGBA", image.size, (0, 0, 0, 0))
    sheen_draw = ImageDraw.Draw(sheen)
    box = (center[0] - disc, center[1] - disc, center[0] + disc, center[1] + disc)
    for start in (200, 20):
        sheen_draw.pieslice(box, start, start + 50, fill=(255, 255, 255, 34))
    image = Image.alpha_composite(image, sheen)
    draw = ImageDraw.Draw(image)

    circle(draw, center, disc * 0.38, fill=LABEL)
    circle(draw, center, disc * 0.38, outline=LABEL_RING, width=max(1, round(big / 120)))
    circle(draw, center, disc * 0.07, fill=background or (0, 0, 0, 0))
    return image.resize((size, size), Image.Resampling.LANCZOS)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    # iOS rounds the corners, so leave a margin around the disc.
    record(180, 0.80, PAPER).convert("RGB").save(OUT / "record-club-180.png", optimize=True)
    record(32, 0.96, None).save(OUT / "record-club-32.png", optimize=True)


if __name__ == "__main__":
    main()
