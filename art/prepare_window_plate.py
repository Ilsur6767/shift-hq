"""Use the empty-window edit inside the glass while preserving the original exterior."""

import argparse
from pathlib import Path

from PIL import Image, ImageChops

from prepare_living_facade import PIXELS, pixelize


PANES = ((306, 97, 381, 135), (398, 150, 467, 188), (486, 150, 555, 188))
MEETING_CROP = (393, 145, 474, 193)


def export(source, meeting_floor=None):
    with Image.open(PIXELS / "shift-facade-composed.png") as original:
        original = original.convert("RGB")
    empty = pixelize(source, original.size, 68).convert("RGB")
    plate = original.copy()
    mask = Image.new("1", plate.size)
    for pane in PANES:
        plate.paste(empty.crop(pane), pane)
        mask.paste(1, pane)
    if meeting_floor:
        x, y, right, bottom = MEETING_CROP
        meeting = pixelize(meeting_floor, (right - x, bottom - y), 44).convert("RGB")
        left, top, right, bottom = PANES[1]
        plate.paste(meeting.crop((left - x, top - y, right - x, bottom - y)), (left, top))
    if ImageChops.difference(original, plate).getbbox() is None:
        raise ValueError("The empty room plate has no edits.")
    if ImageChops.difference(original, Image.composite(original, plate, mask)).getbbox():
        raise ValueError("The edit extends outside the window panes.")
    name = "shift-facade-depth.png" if meeting_floor else "shift-facade-office.png"
    plate.save(PIXELS / name, optimize=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("empty_rooms", type=Path)
    parser.add_argument("--meeting-floor", type=Path)
    args = parser.parse_args()
    export(args.empty_rooms, args.meeting_floor)
