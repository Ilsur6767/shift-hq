"""Fit the ImageGen strip to the original facade windows with binary alpha."""

import argparse
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
FRAME = (18, 28)
COLORS = ("302238", "483546", "624751", "865b54", "aa7558", "494157", "665869", "3e696f",
          "568c89", "984b40", "c7795b", "ca8463", "e4a77b", "facb94", "ffe3b5", "f9eee2")


def export(source):
    source = source.convert("RGBA")
    atlas = Image.new("RGBA", (FRAME[0] * 3, FRAME[1] * 2))
    palette = Image.new("P", (1, 1))
    channel_values = [value for color in COLORS for value in bytes.fromhex(color)]
    palette.putpalette(channel_values + channel_values[-3:] * (256 - len(COLORS)))
    for row in range(2):
        for col in range(3):
            tile = source.crop((source.width * col // 3, source.height * row // 2,
                                source.width * (col + 1) // 3, source.height * (row + 1) // 2))
            alpha = tile.getchannel("A").point(lambda value: 255 if value >= 180 else 0)
            tile.putalpha(alpha)
            box = alpha.getbbox()
            if box is None or box[2] - box[0] > tile.width * .75:
                raise ValueError(f"Unclear sprite silhouette at {row}, {col}")
            tile = tile.crop(box)
            fit = tile.resize((round(tile.width * 26 / 458), round(tile.height * 26 / 458)), Image.Resampling.NEAREST)
            rgb = fit.convert("RGB").quantize(palette=palette, dither=Image.Dither.NONE).convert("RGBA")
            rgb.putalpha(fit.getchannel("A"))
            atlas.alpha_composite(rgb, (col * FRAME[0] + (FRAME[0] - rgb.width) // 2,
                                        (row + 1) * FRAME[1] - rgb.height - 1))
    assert set(atlas.getchannel("A").getdata()) == {0, 255}
    atlas.save(ROOT / "public" / "pixels" / "shift-window-workers.png", optimize=True)
    sheet = Image.new("RGB", (580, 306), "#171821")
    draw = ImageDraw.Draw(sheet)
    scaled = atlas.resize((270, 280), Image.Resampling.NEAREST)
    for index, (color, label) in enumerate((("#59445f", "On evening glass"), ("#c5aa86", "On a light floor"))):
        draw.text((10 + index * 290, 5), label, fill="#fff5df")
        layer = Image.new("RGB", scaled.size, color)
        layer.paste(scaled, mask=scaled.getchannel("A"))
        sheet.paste(layer, (10 + index * 290, 20))
    sheet.save(ROOT / "qa" / "window-sprites-alpha.png")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("strip", type=Path)
    export(Image.open(parser.parse_args().strip))
