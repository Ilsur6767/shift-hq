"""Package the approved workbench without resampling or palette reduction."""

import argparse
from pathlib import Path

from PIL import Image, ImageChops

from prepare_living_facade import PIXELS


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    with Image.open(parser.parse_args().source) as source:
        artwork = source.convert("RGB")
        color_profile = source.info.get("icc_profile")
    destination = PIXELS / "shift-workbench-full.webp"
    artwork.save(destination, lossless=True, method=6, icc_profile=color_profile or b"")
    with Image.open(destination) as exported:
        if exported.size != artwork.size or ImageChops.difference(artwork, exported.convert("RGB")).getbbox():
            raise ValueError("The workbench export changed the source image.")
