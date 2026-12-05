"""Fit the ImageGen arrival assets to the office's native pixel grid."""

import argparse
from pathlib import Path

from PIL import Image, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parents[1]
PIXELS = ROOT / "public" / "pixels"
STAGE = (640, 384)
NO_DITHER = Image.Dither.NONE
CAR_SCALE = 2
CAR_ALPHA = 196


def indexed_scene(source, size, colors):
    # Contract subpixel noise before reducing the palette. The app enlarges the result with NEAREST.
    fitted = ImageOps.fit(source.convert("RGB"), size, method=Image.Resampling.BOX)
    sharpened = fitted.filter(ImageFilter.UnsharpMask(radius=1, percent=38, threshold=4))
    return sharpened.quantize(colors=colors, method=Image.Quantize.MEDIANCUT, dither=NO_DITHER)


def opaque_bounds(source, alpha_cut):
    return source.convert("RGBA").getchannel("A").point(lambda value: 255 if value >= alpha_cut else 0).getbbox()


def native_sprite(source, width, colors, alpha_cut, bounds=None):
    rgba = source.convert("RGBA")
    bounds = bounds or opaque_bounds(rgba, alpha_cut)
    if not bounds:
        raise ValueError("The generated sprite has no opaque silhouette.")
    trimmed = rgba.crop(bounds)
    size = (width, round(width * trimmed.height / trimmed.width))
    sprite = trimmed.resize(size, Image.Resampling.BOX)
    mask = sprite.getchannel("A").point(lambda value: 255 if value >= alpha_cut else 0)
    limited = sprite.quantize(colors=colors, method=Image.Quantize.FASTOCTREE, dither=NO_DITHER).convert("RGBA")
    # Keep hard, binary edges. Pixels beyond the mask remain fully transparent.
    limited.putalpha(mask)
    return limited


def mark_sprite(source):
    native = native_sprite(source, 25, 16, 164)
    mark = Image.new("RGBA", (32, 32))
    for y in range(native.height):
        for x in range(native.width):
            r, g, b, a = native.getpixel((x, y))
            if a:
                light = r + g + b > 535
                rgb = (251, 224, 185) if light else (206, 126, 75)
                mark.putpixel((x + (32 - native.width) // 2, y + (32 - native.height) // 2), (*rgb, 255))
    return mark


def car_sprite(source, box):
    if not box:
        raise ValueError("The generated car has no opaque silhouette.")
    trimmed = source.convert("RGBA").crop(box)
    width = 108
    height = round(width * trimmed.height / trimmed.width)
    sprite = trimmed.resize((width * CAR_SCALE, height * CAR_SCALE), Image.Resampling.BOX)
    sprite.putalpha(sprite.getchannel("A").point(lambda value: 255 if value >= CAR_ALPHA else 0))
    return sprite


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("facade", "car", "car-open", "mark", "foyer"):
        parser.add_argument(f"--{name}", type=Path)
    args = parser.parse_args()
    PIXELS.mkdir(parents=True, exist_ok=True)
    if args.facade:
        indexed_scene(Image.open(args.facade), STAGE, 144).save(PIXELS / "shift-facade.png", optimize=True)
    if args.car:
        source = Image.open(args.car)
        box = opaque_bounds(source, CAR_ALPHA)
        car = car_sprite(source, box)
        car.save(PIXELS / "shift-car.png", optimize=True)
        if args.car_open:
            alternate = Image.open(args.car_open)
            if alternate.size != source.size:
                raise ValueError("Both car source frames must share dimensions.")
            opened = car_sprite(alternate, box)
            # Localize the generated opening. The roof, wheels, headlights and paint stay identical.
            area = tuple(edge * CAR_SCALE for edge in (26, 4, 51, 35))
            result = car.copy()
            result.paste(opened.crop(area), area[:2])
            result.save(PIXELS / "shift-car-open.png", optimize=True)
    if args.mark:
        mark_sprite(Image.open(args.mark)).save(PIXELS / "shift-mark.png", optimize=True)
    if args.foyer:
        foyer = Image.open(args.foyer)
        indexed_scene(foyer, (62, 55), 44).save(PIXELS / "shift-foyer.png", optimize=True)
        indexed_scene(foyer, (248, 220), 96).save(PIXELS / "shift-foyer-detail.png", optimize=True)
        indexed_scene(foyer, (312, 218), 96).save(PIXELS / "shift-lobby.png", optimize=True)


if __name__ == "__main__":
    main()
