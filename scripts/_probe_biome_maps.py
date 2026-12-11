from PIL import Image
import os

paths = [
    r".world_sandbox_assets\nirn_unified\planet\nirn_biome_mask_4k.webp",
    r".world_sandbox_assets\nirn_unified\provincial_4k\skyrim\biome_4k.png",
    r".world_sandbox_assets\nirn_unified\provincial_4k\cyrodiil\biome_4k.png",
    r".world_sandbox_assets\nirn_unified\provincial_4k\morrowind\biome_4k.png",
]

for p in paths:
    if not os.path.exists(p):
        print("missing", p)
        continue
    im = Image.open(p)
    print(f"\n{p}\n  mode={im.mode} size={im.size} bytes={os.path.getsize(p)}")
    bands = im.convert("RGBA").split()
    for name, band in zip("RGBA", bands):
        hist = band.getdata()
        n = len(hist)
        nonzero = sum(1 for v in hist if v > 8)
        mean = sum(hist) / n
        print(f"    {name}: mean={mean:6.1f} nonzero(>8)={100.0*nonzero/n:5.1f}%  max={max(hist)}")
