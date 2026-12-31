"""Generates media/icon.png (128x128) for the extension: two opposite arrows on a blue tile."""
from pathlib import Path
from PIL import Image, ImageDraw

S = 512
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))

# vertical gradient clipped to a rounded square
grad = Image.new("RGBA", (S, S))
gd = ImageDraw.Draw(grad)
top = (59, 130, 246)
bottom = (29, 78, 216)
for y in range(S):
    t = y / (S - 1)
    gd.line([(0, y), (S, y)], fill=tuple(round(top[i] + (bottom[i] - top[i]) * t) for i in range(3)) + (255,))
mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle([16, 16, S - 16, S - 16], radius=112, fill=255)
img.paste(grad, (0, 0), mask)

d = ImageDraw.Draw(img)
white = (255, 255, 255, 255)
# top arrow -> right
d.rounded_rectangle([86, 168, 306, 212], radius=22, fill=white)
d.polygon([(306, 134), (426, 190), (306, 246)], fill=white)
# bottom arrow -> left
d.rounded_rectangle([206, 300, 426, 344], radius=22, fill=white)
d.polygon([(206, 266), (86, 322), (206, 378)], fill=white)

out = Path(__file__).resolve().parent.parent / "media" / "icon.png"
img.resize((128, 128), Image.LANCZOS).save(out, "PNG", optimize=True)
print(f"wrote {out}")
