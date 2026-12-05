"""Export the four LimeZu people, complete side chairs, and room materials."""

import argparse
from pathlib import Path
from zipfile import ZipFile

from PIL import Image, ImageChops, ImageOps

OUTPUT = Path(__file__).resolve().parents[1] / "public" / "pixels"
ROOT = "Modern tiles_Free/"
NAMES = ("Adam", "Alex", "Amelia", "Bob")
MV_COLUMNS = (2, 3, 1, 0)
# Game order: front, left, right, back. The separate idle strip uses a different order.
IDLE_COLUMNS = (3, 2, 0, 1)
IDLE_FRAMES = 6
CHAIR_GROUND = (167, 151, 150, 255)


def load(archive, path):
    with archive.open(ROOT + path) as file:
        return Image.open(file).convert("RGBA")


def tint(source, colors):
    """Keep the original pixel clusters and remap only the ordered color swatches."""
    swatches = sorted({pixel for pixel in source.getdata() if pixel[3]}, key=lambda p: sum(p[:3]))
    if len(swatches) != len(colors):
        raise ValueError(f"Expected {len(colors)} swatches, got {len(swatches)}.")
    palette = dict(zip(swatches, ((*bytes.fromhex(color), 255) for color in colors)))
    output = Image.new("RGBA", source.size)
    output.putdata([palette.get(pixel, (0, 0, 0, 0)) for pixel in source.getdata()])
    return output


def chair_sprite(source):
    # Remove the atlas's opaque ground swatch without erasing any leg or changing its anchor.
    sprite = source.crop(source.getbbox())
    sprite.putdata([(0, 0, 0, 0) if pixel == CHAIR_GROUND else pixel for pixel in sprite.getdata()])
    return sprite


def export_room(archive, furniture):
    builder = load(archive, "Interiors_free/16x16/Room_Builder_free_16x16.png")
    # One continuous 16-pixel hall tile, wall face, horizontal and vertical cap, noticeboard.
    atlas = Image.new("RGBA", (64, 32))
    floor = tint(builder.crop((176, 112, 192, 128)),
                 ("514953", "625866", "695d6b", "706372", "776a79", "807482"))
    wallpaper = tint(builder.crop((16, 272, 32, 304)),
                     ("322b37", "625461", "786773", "81717b", "b19a90"))
    cap = tint(builder.crop((112, 16, 128, 22)), ("342b36", "b79b8a"))
    notice = furniture.crop((0, 41 * 16, 32, 42 * 16))
    atlas.paste(floor, (0, 0))
    atlas.paste(wallpaper, (16, 0))
    atlas.paste(cap, (32, 0))
    atlas.paste(cap.transpose(Image.Transpose.ROTATE_90), (50, 0))
    atlas.paste(notice, (32, 16))
    atlas.save(OUTPUT / "limezu-room-materials.png", optimize=True)


def export_office(furniture):
    """Keep the original LimeZu desk, computer, keyboard, chair and window together."""
    atlas = Image.new("RGBA", (96, 48))
    desk = furniture.crop((117, 224, 155, 237))
    computer = furniture.crop((48, 144, 64, 160))
    keyboard = furniture.crop((64, 112, 77, 128)).transpose(Image.Transpose.ROTATE_90)
    keyboard = keyboard.resize((16, 7), Image.Resampling.NEAREST)
    chair = furniture.crop((16, 617, 32, 635))
    glass = furniture.crop((147, 400, 172, 411))
    for prop, origin in ((desk, (0, 0)), (computer, (40, 0)), (keyboard, (56, 0)),
                         (chair, (72, 0)), (glass, (0, 20))):
        atlas.paste(prop, origin)
    atlas.save(OUTPUT / "limezu-office.png", optimize=True)


def export(archive):
    mv = load(archive, "Characters_free/RPGMAKERMV/Characters_MV.png")
    people = Image.new("RGBA", (16 * 32, len(NAMES) * 32))
    seated = Image.new("RGBA", (12 * 32, len(NAMES) * 32))
    relaxed = Image.new("RGBA", seated.size)
    breathing = Image.new("RGBA", (4 * IDLE_FRAMES * 32, len(NAMES) * 32))
    for row, name in enumerate(NAMES):
        idle = load(archive, f"Characters_free/{name}_idle_16x16.png")
        idle_animation = load(archive, f"Characters_free/{name}_idle_anim_16x16.png")
        chairs = load(archive, f"Characters_free/{name}_sit_16x16.png")
        reclined = load(archive, f"Characters_free/{name}_sit2_16x16.png")
        if idle.size != (64, 32) or idle_animation.size != (384, 32) or chairs.size != (384, 32) or reclined.size != chairs.size:
            raise ValueError(f"{name}: unexpected LimeZu sheet dimensions")
        for direction, idle_column in enumerate(IDLE_COLUMNS):
            x = idle_column * 16
            frames = [idle.crop((x, 0, x + 16, 32))]
            for frame in range(IDLE_FRAMES):
                source_x = (idle_column * IDLE_FRAMES + frame) * 16
                dest_x = (direction * IDLE_FRAMES + frame) * 32 + 8
                breathing.paste(idle_animation.crop((source_x, 0, source_x + 16, 32)), (dest_x, row * 32))
            for gait in range(3):
                x, y = (MV_COLUMNS[row] * 3 + gait) * 48, direction * 96
                original = mv.crop((x, y, x + 48, y + 96))
                native = original.resize((16, 32), Image.Resampling.NEAREST)
                restored = native.resize((48, 96), Image.Resampling.NEAREST)
                bg = Image.new("RGBA", original.size, "#303732")
                if ImageChops.difference(Image.alpha_composite(bg, original), Image.alpha_composite(bg, restored)).convert("RGB").getbbox():
                    raise ValueError(f"{name}: RPG Maker frame is not exact 3×")
                frames.append(native)
            for frame, pixels in enumerate(frames):
                people.paste(pixels, ((direction * 4 + frame) * 32 + 8, row * 32))
        seated.paste(chairs, (0, row * 32))
        relaxed.paste(reclined, (0, row * 32))
    people.save(OUTPUT / "limezu-people.png", optimize=True)
    seated.save(OUTPUT / "limezu-seated.png", optimize=True)
    relaxed.save(OUTPUT / "limezu-relaxed.png", optimize=True)
    breathing.save(OUTPUT / "limezu-breathing.png", optimize=True)
    furniture = load(archive, "Interiors_free/16x16/Interiors_free_16x16.png")
    # The legs continue across the next atlas row.
    side_with_legs = furniture.crop((160, 31 * 16, 176, 33 * 16))
    chair = chair_sprite(side_with_legs)
    chair.save(OUTPUT / "limezu-chair-right.png", optimize=True)
    ImageOps.mirror(chair).save(OUTPUT / "limezu-chair-left.png", optimize=True)
    # Export an isolated front/back view in the same timber palette as the side chair.
    front = chair_sprite(furniture.crop((64, 512, 80, 528)))
    front.save(OUTPUT / "limezu-chair-front.png", optimize=True)
    rear = Image.new("RGBA", (front.width, 19))
    rear.alpha_composite(front, (0, 19 - front.height))
    rear.save(OUTPUT / "limezu-chair-back.png", optimize=True)
    export_room(archive, furniture)
    export_office(furniture)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    with ZipFile(args.archive) as source:
        export(source)
