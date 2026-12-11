"""Debug: paint the lake plate's painted-water pixels magenta so their landing spot is visible."""
from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image

P = Path(
    r"C:\download\sandworld-clean-v3\.world_sandbox_assets\nirn_unified"
    r"\lake_rumare_integrated\rumare_integrated_albedo.webp"
)
OUT = Path(r"C:\Users\Administrator\AppData\Local\Temp\ws_perf\lake_plate_debug.webp")

img = Image.open(P).convert("RGB")
rgb = np.asarray(img, dtype=np.float32) / 255.0
r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
water = ((b - r) > 0.05) & (g >= r - 0.01) & (luma < 0.82)
out = rgb.copy()
out[water] = np.array([1.0, 0.0, 0.9], dtype=np.float32)
Image.fromarray((out * 255).astype(np.uint8)).save(OUT, quality=95)
print("wrote", OUT, "water pct", round(float(water.mean()) * 100, 1))
