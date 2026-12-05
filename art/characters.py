"""Extend the original office cast using their source pixels and Julia's walk."""

from dataclasses import dataclass, replace
from PIL import Image, ImageDraw

WIDTH, HEIGHT = 32, 36
DIRECTIONS = ("Foward", "Left", "Rigth", "Up")
LABELS = ("Julia", "Boss", "Worker 1", "Worker 2", "Worker 4")
BLACK = (0, 0, 0)
JULIA_HAIR = {"884625", "5f3520", "422110"}
JULIA_SHIRT = ("e2d229", "ccad1b", "ad7814")
JULIA_PANTS = ("38496f", "202d4a")
JULIA_SKIN = ("98552c", "7b4626", "693211", "6d3918")
FRONT_HAIR_SHADOW = (66, 33, 16)


def colors(*values):
    return tuple(tuple(bytes.fromhex(value)) for value in values)


@dataclass(frozen=True)
class Person:
    source: str
    hair: tuple
    shirt: tuple
    pants: tuple
    skin: tuple
    eyes: str
    collar: str
    recolor: tuple = ()


PEOPLE = (
    Person("boss", colors("c29756", "a17839", "8b652a"), colors("d2d2d2", "a5a595", "74746a"),
           colors("4a75a5", "38496f"), colors("edb98b", "d69b6b", "b67c56", "a26b49"), "4775a0", "4a75a5"),
    Person("worker1", colors("525252", "373737", "212121"), colors("cecece", "a3a3a3", "7e7e7e"),
           colors("4a75a5", "38496f"), colors("cf996e", "b17b57", "915d44", "77483a"), "4f6b49", "4a75a5"),
    Person("worker2", colors("d0c339", "c6b828", "a79a18"), colors("de2020", "be1a1a", "841719"),
           colors("414141", "292929"), colors("f3bb91", "d89b6e", "b67858", "9a6047"), "346aa4", "e5d6b7"),
    Person("worker4", colors("4c94e4", "3584c0", "185ca7"), colors("4a75a5", "38496f", "253958"),
           colors("643d2f", "442c28"), colors("dcaa83", "c99063", "a6684b", "88513f"), "5d7948", "a3b8c2"),
)

# Eleven alternate wardrobes use the five canon silhouettes instead of an unrelated mannequin.
VARIANTS = [
    (0, ("c66d43", "9c4439", "65302c"), ("c2d5a5", "8da76d", "5a7549"), "6c724c"),
    (1, ("b68f61", "897050", "64503c"), ("909fbc", "5e7397", "435577"), "bfc9df"),
    (2, ("6b485e", "503548", "342635"), ("e6ae84", "b97560", "8f5149"), "f6c992"),
    (3, ("749384", "4f746a", "355550"), ("badbd0", "7da69d", "537b73"), "e5d3b1"),
    (4, ("4d332c", "3e2923", "291c1a"), ("bd7856", "a05737", "713a29"), "f3b26c"),
    (2, ("c7754b", "a65640", "763930"), ("cccae0", "a6a0be", "756f93"), "d1b3d4"),
    (1, ("58484d", "3c3238", "2b242b"), ("aec493", "83a076", "546e57"), "e3dcb0"),
    (0, ("613c34", "482e29", "302020"), ("d69578", "b66c58", "894638"), "d9aba7"),
    (1, ("b3a68d", "8b806e", "645d51"), ("95bbc9", "6694a7", "466a82"), "ded7ba"),
    (3, ("875242", "634132", "462e29"), ("cfb963", "ad9343", "7d6a33"), "e8d4a4"),
    (2, ("8d6894", "6c4b79", "4a3457"), ("adc5af", "83a48d", "597d6e"), "ebdaba"),
]


def rear_hair(original, palette):
    """Keep the original hair clusters and their immediate black contour."""
    area = original.crop((16, 23, 45, 49))
    filled = {(x, y) for y in range(area.height) for x in range(area.width) if area.getpixel((x, y))[:3] in palette}
    hair = Image.new("RGBA", area.size)
    for y in range(area.height):
        for x in range(area.width):
            pixel = area.getpixel((x, y))
            edge = pixel == (*BLACK, 255) and any((x + dx, y + dy) in filled for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)))
            if (x, y) in filled or edge:
                hair.putpixel((x, y), pixel)
    return hair.crop(hair.getbbox())


def standing_body(original, person, facing):
    """Preserve the animated outline, footwear, timing and leg separation of the pack."""
    mapping = dict(zip(colors(*JULIA_SHIRT, *JULIA_PANTS, *JULIA_SKIN), (*person.shirt, *person.pants, *person.skin)))
    head_colors = set(colors(*JULIA_HAIR))
    body = Image.new("RGBA", original.size)
    start = (21, 22, 22, 23)[facing]
    for y in range(start, HEIGHT):
        for x in range(WIDTH):
            p = original.getpixel((x, y))
            if not p[3] or p[:3] in head_colors:
                continue
            if facing == 0 and y < 23 and p[:3] in colors(*JULIA_SKIN):
                continue
            if y < 25 and p[:3] == BLACK:
                # Only keep the boundary of the torso, not the old hair contour.
                shirt = original.getpixel((x + (1 if x < 16 else -1), y))
                if shirt[:3] not in colors(*JULIA_SHIRT):
                    continue
            rgb = mapping.get(p[:3], p[:3])
            if y < 27 and p[:3] == (255, 255, 255):
                rgb = colors(person.collar)[0]
            body.putpixel((x, y), (*rgb, 255))
    return body


def front_face(head, frame, person):
    """Keep the original pixel footprint and expression under the new hairline."""
    bob = frame.getbbox()[1] - 4
    light, shade, iris_dark, iris, highlight = colors("98552c", "6d3918", "147d1e", "26a031", "ffffff")
    eye = colors(person.eyes)[0]
    # The seated heads shade the face; keep its values close to the pack's original front.
    def blend(source, target):
        return tuple(round(.65 * a + .35 * b) for a, b in zip(source, target))

    palette = {
        light: blend(light, person.skin[0]),
        shade: blend(shade, person.skin[2]),
        iris_dark: tuple(channel * 2 // 3 for channel in eye),
        iris: eye,
        highlight: (244, 230, 197),
        BLACK: BLACK,
    }
    for y in range(16 + bob, 22 + bob):
        for x in range(9, 26):
            target = (x - 1, y)
            pixel = frame.getpixel((x, y))
            if not pixel[3]:
                continue
            if 12 <= x < 24 and pixel[:3] in palette:
                head.putpixel(target, (*palette[pixel[:3]], 255))
            elif pixel[:3] == FRONT_HAIR_SHADOW and head.getpixel(target)[:3] in person.hair:
                # Bring the source face's wraparound shadow across the forehead-facing hair.
                head.putpixel(target, (*person.hair[2], 255))


def profile_face(head, person, facing, bottom):
    draw = ImageDraw.Draw(head)
    skin, shadow, _, _ = person.skin
    eye = colors(person.eyes)[0]
    x = (0, -6, 6)[facing]
    y = bottom - 11

    def polygon(points, color):
        draw.polygon([(px + x, py + y) for px, py in points], fill=(*color, 255))

    def dash(x0, y0, x1, y1, color):
        draw.rectangle((x0 + x, y0 + y, x1 + x, y1 + y), fill=(*color, 255))

    points = [(12, 0), (18, 0), (19, 2), (18, 4), (20, 6), (19, 7), (18, 7), (18, 9), (15, 11), (11, 11), (10, 7), (11, 3)]
    if facing == 1:
        points = [(31 - px, py) for px, py in points]
    polygon(points, BLACK)
    profile = [(12, 2), (17, 1), (17, 4), (19, 6), (17, 7), (17, 9), (15, 10), (11, 10), (11, 6)]
    polygon([(31 - px, py) for px, py in profile] if facing == 1 else profile, skin)
    dash(15, 4, 16, 4, eye)
    ear_x = 11 if facing == 2 else 19
    dash(ear_x, 6, ear_x + 1, 7, shadow)


def extend_person(frame, hair, person, facing):
    image = standing_body(frame, person, facing)
    top = frame.getbbox()[1]
    bottom = top + (19 if facing == 3 else 18)
    head = Image.new("RGBA", frame.size)
    if person.recolor:
        recolored = Image.new("RGBA", hair.size)
        remap = dict(zip(person.recolor, person.hair))
        recolored.putdata([(*remap.get(pixel[:3], pixel[:3]), pixel[3]) for pixel in hair.getdata()])
        hair = recolored
    center = (16, 14, 16, 16)[facing]
    head.paste(hair, (center - hair.width // 2, bottom - hair.height + 1))
    if facing == 0:
        front_face(head, frame, person)
    elif facing != 3:
        profile_face(head, person, facing, bottom + 1)
        for y in range(1, bottom):
            for x in range(1, WIDTH - 1):
                if head.getpixel((x, y)) != (*BLACK, 255):
                    continue
                neighbors = [head.getpixel((x + dx, y + dy))[:3] for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))]
                if all(rgb in person.hair for rgb in neighbors):
                    head.putpixel((x, y), (*person.hair[1], 255))
    image.alpha_composite(head)
    return image


def julia_variant(frame, hair, shirt, collar):
    mapping = dict(zip(colors("884625", "5f3520", "422110", *JULIA_SHIRT), colors(*hair, *shirt)))
    result = Image.new("RGBA", frame.size)
    result.putdata([(*(colors(collar)[0] if index // WIDTH in (23, 24, 25) and pixel[:3] == (255, 255, 255)
                      else mapping.get(pixel[:3], pixel[:3])), pixel[3]) for index, pixel in enumerate(frame.getdata())])
    return result


def cast_frames(source, load):
    """Return one sheet of 4 directions × 4 original timing frames per person."""
    julia = []
    for direction in DIRECTIONS:
        strip = load(source, f"Julia_walk_{direction}")
        julia.append([strip.crop((64 * n + 15, 12, 64 * n + 47, 48)) for n in range(4)])
    frames = [julia]
    raw = [load(source, person.source) for person in PEOPLE]
    heads = [rear_hair(original, person.hair) for original, person in zip(raw, PEOPLE)]
    for index, person in enumerate(PEOPLE):
        frames.append([[extend_person(frame, heads[index], person, facing) for frame in direction]
                       for facing, direction in enumerate(julia)])
    for source_index, hair, shirt, collar in VARIANTS:
        if source_index == 0:
            frames.append([[julia_variant(frame, hair, shirt, collar) for frame in direction] for direction in julia])
            continue
        base = PEOPLE[source_index - 1]
        variant = replace(base, hair=colors(*hair), shirt=colors(*shirt), collar=collar, recolor=base.hair)
        frames.append([[extend_person(frame, heads[source_index - 1], variant, facing) for frame in direction]
                       for facing, direction in enumerate(julia)])
    return frames, raw, heads
