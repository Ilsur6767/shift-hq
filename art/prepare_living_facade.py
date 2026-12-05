"""Rebuild the generated street as a chunky, fixed-grid game asset."""

import argparse
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
PIXELS = ROOT / "public" / "pixels"


def pixelize(path, grid, colors):
    source = Image.open(path).convert("RGB")
    fitted = ImageOps.fit(source, grid, method=Image.Resampling.BOX)
    return fitted.quantize(colors=colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--facade", type=Path, required=True)
    parser.add_argument("--workbench", type=Path)
    variants = parser.add_mutually_exclusive_group()
    variants.add_argument("--clean", action="store_true", help="Export the simplified glass and lantern geometry.")
    variants.add_argument("--composed", action="store_true", help="Preserve the full-resolution unified street illustration.")
    args = parser.parse_args()
    if args.composed:
        pixelize(args.facade, (640, 384), 68).save(PIXELS / "shift-facade-composed.png", optimize=True)
    else:
        facade = pixelize(args.facade, (320, 192), 36 if args.clean else 46)
        name = "shift-facade-clean.png" if args.clean else "shift-facade-living.png"
        facade.resize((640, 384), Image.Resampling.NEAREST).save(PIXELS / name, optimize=True)
    if args.workbench:
        pixelize(args.workbench, (240, 160), 36).save(PIXELS / "shift-workbench.png", optimize=True)


if __name__ == "__main__":
    main()
