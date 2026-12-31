# Crops a screenshot to the left panel region and trims trailing uniform background rows.
# (Chrome headless enforces a minimum window width, so the panel is rendered inside a fixed-width iframe
#  host page and the surrounding host area is cropped away here.)
# Usage: python scripts/crop_png.py <file.png> <bg-hex> <padding-device-px> [crop-width-device-px]
import sys
from PIL import Image


def main() -> None:
    src, bg_hex, pad = sys.argv[1], sys.argv[2].lstrip('#'), int(sys.argv[3])
    crop_w = int(sys.argv[4]) if len(sys.argv) > 4 else 0
    img = Image.open(src).convert('RGB')
    w, h = img.size
    if crop_w > 0 and crop_w < w:
        img = img.crop((0, 0, crop_w, h))
    w, h = img.size
    bg = tuple(int(bg_hex[i : i + 2], 16) for i in (0, 2, 4))
    px = img.load()
    last = h - 1
    while last > 0:
        hit = False
        for x in range(0, w, 2):
            p = px[x, last]
            if abs(p[0] - bg[0]) + abs(p[1] - bg[1]) + abs(p[2] - bg[2]) > 14:
                hit = True
                break
        if hit:
            break
        last -= 1
    new_h = min(h, last + 1 + pad)
    clipped = new_h >= h
    img.crop((0, 0, w, new_h)).save(src, optimize=True)
    print(f"CROP {w}x{new_h} clipped={clipped}")


if __name__ == '__main__':
    main()
