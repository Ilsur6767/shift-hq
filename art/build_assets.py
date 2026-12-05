"""Prepare the supplied office PNGs and a native 1× standing character atlas."""

import argparse
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

from PIL import Image, ImageDraw, ImageFont
from characters import WIDTH, HEIGHT, LABELS, cast_frames

ROOT = Path(__file__).resolve().parents[1]
PIXELS = ROOT / "public" / "pixels"
PACK = {
    "Chair": "chair", "desk": "desk", "desk-with-pc": "desk-pc", "plant": "plant",
    "water-cooler": "cooler", "coffee-maker": "coffee", "cabinet": "cabinet",
    "printer": "printer", "office-partitions-1": "divider", "Trash": "trash",
    "writing-table": "table", "PC1": "pc",
}


def load(archive, name):
    with archive.open(f"free-office-pixel-art/{name}.png") as file:
        return Image.open(BytesIO(file.read())).convert("RGBA")


def crop(image):
    bounds = image.getbbox()
    return image.crop(bounds) if bounds else image


def sheet(images, path, width=5, size=(128, 112), scale=2, background="#25293a"):
    output = Image.new("RGB", (width * size[0], ((len(images) + width - 1) // width) * size[1]), background)
    draw = ImageDraw.Draw(output)
    for i, (name, image) in enumerate(images):
        x, y = (i % width) * size[0], (i // width) * size[1]
        factor = min(scale, (size[0] - 12) / image.width, (size[1] - 22) / image.height)
        fitted = image.resize((max(1, round(image.width * factor)), max(1, round(image.height * factor))), Image.Resampling.NEAREST)
        output.paste(fitted, (x + (size[0] - fitted.width) // 2, y + 3), fitted)
        draw.text((x + 5, y + size[1] - 17), name, fill="#ffffff", font=ImageFont.load_default())
    output.save(path)


def build_people(source):
    frames, originals, hair = cast_frames(source, load)
    atlas = Image.new("RGBA", (WIDTH * 16, HEIGHT * len(frames)))
    front, directions, comparisons = [], [], []
    for row, person in enumerate(frames):
        label = LABELS[row] if row < len(LABELS) else f"{row + 1:02d}"
        front.append((label, person[0][0]))
        if 0 < row < len(LABELS):
            comparisons.extend([
                (f"{label} / original", originals[row - 1]),
                ("Source hair pixels", hair[row - 1]),
                ("Standing / front", person[0][0]),
                ("Standing / side", person[1][0]),
                ("Standing / rear", person[3][0]),
            ])
        for facing, direction in enumerate(person):
            for gait, image in enumerate(direction):
                atlas.paste(image, ((facing * 4 + gait) * WIDTH, row * HEIGHT))
                if row < len(LABELS):
                    directions.append((f"{row + 1} {'FLRB'[facing]}{gait}", image))
    atlas.save(ROOT / "qa" / "arlant-legacy-cast.png", optimize=True)
    sheet(front, ROOT / "qa" / "cast.png", width=8, size=(80, 104), scale=2)
    sheet(directions, ROOT / "qa" / "walk-cycles.png", width=16, size=(76, 100), scale=2)
    sheet(comparisons, ROOT / "qa" / "source-comparison.png", width=5, size=(142, 152), scale=2)
    sheet(comparisons, ROOT / "qa" / "source-comparison-light.png", width=5, size=(142, 152), scale=2, background="#786f61")

    # Alternating walk phases for visual review. The game uses the same four frames.
    scale = 4
    previews = []
    for gait in range(4):
        grid = Image.new("RGB", (WIDTH * len(LABELS) * scale, HEIGHT * 4 * scale), "#566055")
        for row, person in enumerate(frames[:len(LABELS)]):
            for facing, direction in enumerate(person):
                scaled = direction[gait].resize((WIDTH * scale, HEIGHT * scale), Image.Resampling.NEAREST)
                grid.paste(scaled, (row * WIDTH * scale, facing * HEIGHT * scale), scaled)
        previews.append(grid)
    previews[0].save(ROOT / "qa" / "walk-preview.gif", save_all=True, append_images=previews[1:], duration=135, loop=0)


def run():
    parser = argparse.ArgumentParser()
    parser.add_argument("archive", type=Path)
    parser.add_argument("--inspect", action="store_true")
    args = parser.parse_args()
    with ZipFile(args.archive) as source:
        if args.inspect:
            names = [name.split("/")[-1][:-4] for name in source.namelist() if name.endswith(".png")]
            sheet([(name, crop(load(source, name))) for name in names], ROOT / "qa" / "archive-contact.png")
            return
        PIXELS.mkdir(parents=True, exist_ok=True)
        for original, normalized in PACK.items():
            crop(load(source, original)).save(PIXELS / f"{normalized}.png", optimize=True)
        build_people(source)


if __name__ == "__main__":
    run()
