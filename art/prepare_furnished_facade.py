"""Assemble the façade and its approved window edits at twice the scene resolution."""

import argparse
from pathlib import Path

from PIL import Image, ImageOps

from prepare_living_facade import PIXELS
from prepare_window_plate import MEETING_CROP, PANES as EMPTY_PANES


SCALE = 2
STAGE = (640 * SCALE, 384 * SCALE)
PANES = {
    "desk": (486, 97, 554, 134),
    "meeting": (399, 150, 466, 187),
    "lobby": (342, 263, 386, 314),
}


def scaled(box):
    return tuple(value * SCALE for value in box)


def export(facade_source, empty_rooms, meeting_floor, rooms):
    with Image.open(facade_source) as original, Image.open(empty_rooms) as edited:
        facade = ImageOps.fit(original.convert("RGB"), STAGE, method=Image.Resampling.BOX)
        empty = ImageOps.fit(edited.convert("RGB"), STAGE, method=Image.Resampling.BOX)
    for pane in EMPTY_PANES:
        box = scaled(pane)
        facade.paste(empty.crop(box), box)

    x, y, right, bottom = scaled(MEETING_CROP)
    pane = scaled(EMPTY_PANES[1])
    with Image.open(meeting_floor) as source:
        meeting = ImageOps.fit(source.convert("RGB"), (right - x, bottom - y), method=Image.Resampling.BOX)
    left, top, right, bottom = pane
    facade.paste(meeting.crop((left - x, top - y, right - x, bottom - y)), pane)

    # Keep the window coordinates and the original color range of each painting.
    for name, pane in PANES.items():
        left, top, right, bottom = scaled(pane)
        with Image.open(rooms[name]) as painting:
            window = painting.convert("RGB").resize((right - left, bottom - top), Image.Resampling.BOX)
        facade.paste(window, (left, top))
    facade.save(PIXELS / "shift-facade-rooms.png", optimize=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("facade_source", "empty_rooms", "meeting_floor", *PANES):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    export(args.facade_source, args.empty_rooms, args.meeting_floor, vars(args))
